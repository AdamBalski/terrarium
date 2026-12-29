import hashlib
import hmac
import json
import os
import secrets
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from app.db.database import Database
from app.db.repository import HOUSEHOLD_ID, apply_entity_changes, entity_key, read_state, state_etags

DB_PATH = Path(os.getenv("DATABASE_PATH", "/data/household.sqlite3"))
STATIC_PATH = Path(__file__).parent / "static"
app = FastAPI(title="Terrarium — household management")
database = Database(str(DB_PATH))
sessions: dict[str, str] = {}
change_sockets: set[WebSocket] = set()


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 240_000)
    return f"pbkdf2_sha256${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algorithm, salt_hex, digest_hex = stored.split("$", 2)
        if algorithm != "pbkdf2_sha256":
            return False
        actual = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt_hex), 240_000).hex()
        return hmac.compare_digest(actual, digest_hex)
    except (ValueError, TypeError):
        return False


def initialize() -> None:
    database.initialize()


initialize()


class Credentials(BaseModel):
    username: str
    password: str


class Signup(Credentials):
    display_name: str | None = None


class UserPreferences(BaseModel):
    mealPlanExtraWeeks: int = 0


def configured_allowlist(name: str) -> set[str]:
    return {entry.strip().lower() for entry in os.getenv(name, "").split(",") if entry.strip()}


def current_user(request: Request) -> str:
    token = request.cookies.get("terrarium_session", "")
    username = sessions.get(token)
    if not username:
        raise HTTPException(401, "Sign in required")
    if username not in configured_allowlist("ALLOW_LOGIN"):
        sessions.pop(token, None)
        raise HTTPException(403, detail={"code": "login_not_allowed", "message": "Login access is disabled for this username."})
    return username


def start_session(username: str, response: Response) -> None:
    token = secrets.token_urlsafe(32)
    sessions[token] = username
    response.set_cookie(
        "terrarium_session",
        token,
        httponly=True,
        samesite="lax",
        secure=os.getenv("COOKIE_SECURE", "false").lower() == "true",
        max_age=60 * 60 * 24 * 14,
    )


@app.get("/api/health")
def health():
    with database.read() as db:
        db.execute("SELECT 1 FROM schema_migrations LIMIT 1").fetchone()
    return {"status": "ok"}


@app.post("/api/auth/login")
def login(body: Credentials, response: Response):
    username = body.username.strip().lower()
    with database.read() as db:
        row = db.execute("SELECT password_hash, display_name FROM users WHERE username = ?", (username,)).fetchone()
    if not row or not verify_password(body.password, row["password_hash"]):
        raise HTTPException(401, "Username or password is incorrect")
    if username not in configured_allowlist("ALLOW_LOGIN"):
        raise HTTPException(
            403,
            detail={
                "code": "login_not_allowed",
                "message": "Your credentials are valid, but this username is not on the login allowlist yet.",
            },
        )
    start_session(username, response)
    return {"username": username, "displayName": row["display_name"] or username.title()}


@app.post("/api/auth/signup", status_code=201)
def signup(body: Signup):
    allowed = configured_allowlist("ALLOW_SIGNUP")
    username = body.username.strip().lower()
    if username not in allowed:
        raise HTTPException(403, "This username is not on the signup allowlist")
    if len(body.password) < 8:
        raise HTTPException(400, "Password must contain at least 8 characters")
    display_name = (body.display_name or username.title()).strip()[:80]
    with database.transaction(immediate=True) as db:
        try:
            db.execute(
                "INSERT INTO users(username, password_hash, display_name) VALUES (?, ?, ?)",
                (username, hash_password(body.password), display_name),
            )
            db.execute(
                "INSERT INTO household_members(id, household_id, username, display_name, role, created_at) "
                "VALUES (?, ?, ?, ?, 'member', ?)",
                (f"user-{username}", HOUSEHOLD_ID, username, display_name, now()),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(409, "This username already exists")
    return {"username": username, "displayName": display_name, "status": "awaiting_login_allowlist"}


@app.get("/api/auth/me")
def me(request: Request):
    username = current_user(request)
    with database.read() as db:
        row = db.execute("SELECT display_name FROM users WHERE username = ?", (username,)).fetchone()
    return {"username": username, "displayName": (row["display_name"] if row else "") or username.title()}


@app.post("/api/auth/logout")
def logout(request: Request, response: Response):
    sessions.pop(request.cookies.get("terrarium_session", ""), None)
    response.delete_cookie("terrarium_session")
    return {"loggedOut": True}


@app.get("/api/preferences")
def get_preferences(request: Request):
    username = current_user(request)
    with database.read() as db:
        row = db.execute("SELECT preferences FROM user_preferences WHERE username = ?", (username,)).fetchone()
    return json.loads(row["preferences"]) if row else {"mealPlanExtraWeeks": 0}


@app.put("/api/preferences")
def put_preferences(body: UserPreferences, request: Request):
    username = current_user(request)
    if body.mealPlanExtraWeeks < 0 or body.mealPlanExtraWeeks > 52:
        raise HTTPException(400, "Extra weeks must be between 0 and 52")
    preferences = body.model_dump()
    with database.transaction(immediate=True) as db:
        db.execute(
            "INSERT INTO user_preferences(username, preferences) VALUES (?, ?) "
            "ON CONFLICT(username) DO UPDATE SET preferences = excluded.preferences",
            (username, json.dumps(preferences)),
        )
    return preferences


@app.get("/api/state")
def get_state(request: Request):
    current_user(request)
    with database.read() as db:
        state = read_state(db)
        state["entityEtags"] = state_etags(state)
        return state


@app.put("/api/state")
def put_state(payload: dict, request: Request):
    current_user(request)
    raise HTTPException(410, "Whole-state writes are disabled. Update entities with their ETags.")


async def broadcast_change(change: dict) -> None:
    message = {"type": "entity-change", **change}
    stale = []
    for socket in tuple(change_sockets):
        try:
            await socket.send_json(message)
        except Exception:
            stale.append(socket)
    for socket in stale:
        change_sockets.discard(socket)


@app.post("/api/entity-batch")
async def update_entity_batch(payload: dict, request: Request):
    current_user(request)
    changes = payload.get("changes")
    if not isinstance(changes, list) or not changes:
        raise HTTPException(400, "Expected a non-empty changes list")
    try:
        with database.transaction(immediate=True) as db:
            state, applied = apply_entity_changes(db, changes)
    except RuntimeError as error:
        raise HTTPException(412, str(error))
    except (ValueError, KeyError, TypeError) as error:
        raise HTTPException(400, str(error))
    etags = state_etags(state)
    for change in applied:
        await broadcast_change({**change, "etag": etags.get(change["type"], {}).get(change["id"])})
    return {"entityEtags": etags}


@app.put("/api/entities/{entity_type}/{entity_id}")
async def update_entity(entity_type: str, entity_id: str, value: dict, request: Request):
    current_user(request)
    expected = request.headers.get("if-match")
    if not expected:
        raise HTTPException(428, "If-Match is required for entity updates")
    try:
        with database.transaction(immediate=True) as db:
            state, applied = apply_entity_changes(db, [{"type": entity_type, "id": entity_id, "value": value, "etag": expected}])
    except RuntimeError as error:
        raise HTTPException(412, str(error))
    except (ValueError, KeyError, TypeError) as error:
        raise HTTPException(400, str(error))
    etags = state_etags(state)
    result_etag = etags.get(entity_type, {}).get(entity_id)
    await broadcast_change({"type": entity_type, "id": entity_id, "etag": result_etag})
    return Response(content=json.dumps(value), media_type="application/json", headers={"ETag": result_etag or ""})


@app.post("/api/entities/{entity_type}", status_code=201)
async def create_entity(entity_type: str, value: dict, request: Request):
    current_user(request)
    if request.headers.get("if-none-match") != "*":
        raise HTTPException(428, "If-None-Match: * is required when creating an entity")
    key = entity_key(entity_type, value)
    try:
        with database.transaction(immediate=True) as db:
            state, applied = apply_entity_changes(db, [{"type": entity_type, "id": key, "value": value, "etag": None}])
    except RuntimeError as error:
        raise HTTPException(412, str(error))
    except (ValueError, KeyError, TypeError) as error:
        raise HTTPException(400, str(error))
    result_etag = state_etags(state).get(entity_type, {}).get(key)
    await broadcast_change({"type": entity_type, "id": key, "etag": result_etag})
    return Response(content=json.dumps(value), status_code=201, media_type="application/json", headers={"ETag": result_etag or ""})


@app.delete("/api/entities/{entity_type}/{entity_id}")
async def delete_entity(entity_type: str, entity_id: str, request: Request):
    current_user(request)
    expected = request.headers.get("if-match")
    if not expected:
        raise HTTPException(428, "If-Match is required for entity deletions")
    try:
        with database.transaction(immediate=True) as db:
            _, applied = apply_entity_changes(db, [{"type": entity_type, "id": entity_id, "deleted": True, "etag": expected}])
    except RuntimeError as error:
        raise HTTPException(412, str(error))
    except (ValueError, KeyError, TypeError) as error:
        raise HTTPException(400, str(error))
    await broadcast_change({**applied[0], "etag": None})
    return {"deleted": True}


@app.websocket("/api/changes")
async def changes_socket(websocket: WebSocket):
    token = websocket.cookies.get("terrarium_session", "")
    username = sessions.get(token)
    if not username or username not in configured_allowlist("ALLOW_LOGIN"):
        await websocket.close(code=4401)
        return
    await websocket.accept()
    change_sockets.add(websocket)
    try:
        await websocket.send_json({"type": "connected"})
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        change_sockets.discard(websocket)


if STATIC_PATH.exists():
    app.mount("/assets", StaticFiles(directory=STATIC_PATH / "assets"), name="assets")

    @app.get("/{path:path}")
    def frontend(path: str):
        candidate = STATIC_PATH / path
        if path and candidate.is_file() and STATIC_PATH in candidate.resolve().parents:
            return FileResponse(candidate)
        return FileResponse(STATIC_PATH / "index.html")
