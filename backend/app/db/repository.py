import json
import hashlib
import re
import sqlite3
from typing import Any

HOUSEHOLD_ID = "household-main"
ENTITY_COLLECTIONS = {
    "ingredients": "ingredients",
    "recipes": "recipes",
    "folders": "folders",
    "shoppingItems": "shoppingItems",
    "trips": "trips",
    "stores": "stores",
    "events": "events",
    "plans": "plans",
}


def encode(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def decode(value: str | None, fallback: Any) -> Any:
    try:
        return json.loads(value) if value is not None else fallback
    except (TypeError, ValueError):
        return fallback


def entity_key(entity_type: str, value: dict | None = None, key: str | None = None) -> str:
    if entity_type == "household":
        return "main"
    if key is not None:
        return str(key)
    if entity_type == "plans":
        return f"{value.get('recipeId', '')}:{value.get('day', '')}"
    return str(value.get("id", ""))


def entity_etag(value: Any) -> str:
    encoded = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return '"' + hashlib.sha256(encoded).hexdigest() + '"'


def state_etags(state: dict) -> dict[str, dict[str, str]]:
    result: dict[str, dict[str, str]] = {"household": {"main": entity_etag(state["household"])}}
    for entity_type, collection in ENTITY_COLLECTIONS.items():
        result[entity_type] = {entity_key(entity_type, entry): entity_etag(entry) for entry in state.get(collection, [])}
    return result


def apply_entity_changes(connection: sqlite3.Connection, changes: list[dict]) -> tuple[dict, list[dict]]:
    state = read_state(connection)
    etags = state_etags(state)
    prepared = []
    allowed = {"household", *ENTITY_COLLECTIONS}
    for change in changes:
        entity_type = change.get("type")
        value = change.get("value")
        if entity_type not in allowed:
            raise ValueError(f"Unsupported entity type: {entity_type}")
        if entity_type == "household":
            key = "main"
        else:
            if not isinstance(value, dict) and not change.get("deleted"):
                raise ValueError("An entity value must be an object")
            key = entity_key(entity_type, value or {}, change.get("id"))
            if not key or key == "None":
                raise ValueError("An entity id is required")
        actual = etags.get(entity_type, {}).get(key)
        expected = change.get("etag")
        if actual != expected:
            raise RuntimeError(f"Entity changed since it was loaded: {entity_type}/{key}")
        prepared.append((entity_type, key, value, bool(change.get("deleted"))))

    for entity_type, key, value, deleted in prepared:
        if entity_type == "household":
            if deleted:
                raise ValueError("The household cannot be deleted")
            state["household"] = value
            continue
        collection = ENTITY_COLLECTIONS[entity_type]
        entries = state[collection]
        position = next((index for index, entry in enumerate(entries) if entity_key(entity_type, entry) == key), None)
        if deleted:
            if position is not None:
                entries.pop(position)
        elif position is None:
            entries.append(value)
        else:
            entries[position] = value
    write_state(connection, state)
    return read_state(connection), [{"type": entity_type, "id": key, "deleted": deleted} for entity_type, key, _, deleted in prepared]


def read_state(connection: sqlite3.Connection) -> dict:
    household = connection.execute("SELECT name FROM households WHERE id = ?", (HOUSEHOLD_ID,)).fetchone()
    members = [row["display_name"] for row in connection.execute(
        "SELECT display_name FROM household_members WHERE household_id = ? ORDER BY created_at, id", (HOUSEHOLD_ID,)
    )]

    ingredients = [decode(row["data_json"], {}) for row in connection.execute(
        "SELECT data_json FROM ingredients WHERE household_id = ? ORDER BY rowid", (HOUSEHOLD_ID,)
    )]
    locations: dict[str, dict] = {}
    for row in connection.execute(
        "SELECT l.ingredient_id, l.store_id, l.data_json FROM store_ingredient_locations l "
        "JOIN ingredients i ON i.id = l.ingredient_id WHERE i.household_id = ?", (HOUSEHOLD_ID,)
    ):
        locations.setdefault(row["ingredient_id"], {})[row["store_id"]] = decode(row["data_json"], {})
    for ingredient in ingredients:
        ingredient["storeLocations"] = locations.get(ingredient.get("id"), {})

    recipes = [decode(row["data_json"], {}) for row in connection.execute(
        "SELECT data_json FROM recipes WHERE household_id = ? ORDER BY rowid", (HOUSEHOLD_ID,)
    )]
    recipe_ingredients: dict[str, list] = {}
    for row in connection.execute(
        "SELECT recipe_id, data_json FROM recipe_ingredients ORDER BY recipe_id, position"
    ):
        recipe_ingredients.setdefault(row["recipe_id"], []).append(decode(row["data_json"], {}))
    for recipe in recipes:
        recipe["ingredients"] = recipe_ingredients.get(recipe.get("id"), [])

    folders = [decode(row["data_json"], {}) for row in connection.execute(
        "SELECT data_json FROM folders WHERE household_id = ? ORDER BY position, rowid", (HOUSEHOLD_ID,)
    )]
    stores = [decode(row["data_json"], {}) for row in connection.execute(
        "SELECT data_json FROM stores WHERE household_id = ? ORDER BY rowid", (HOUSEHOLD_ID,)
    )]
    shopping_items = [decode(row["data_json"], {}) for row in connection.execute(
        "SELECT data_json FROM shopping_items WHERE household_id = ? ORDER BY position, rowid", (HOUSEHOLD_ID,)
    )]
    trips = [decode(row["data_json"], {}) for row in connection.execute(
        "SELECT data_json FROM shopping_trips WHERE household_id = ? ORDER BY rowid", (HOUSEHOLD_ID,)
    )]
    trip_items: dict[str, list[str]] = {}
    for row in connection.execute(
        "SELECT ti.trip_id, ti.item_id FROM shopping_trip_items ti "
        "JOIN shopping_trips t ON t.id = ti.trip_id WHERE t.household_id = ? ORDER BY ti.trip_id, ti.position", (HOUSEHOLD_ID,)
    ):
        trip_items.setdefault(row["trip_id"], []).append(row["item_id"])
    for trip in trips:
        trip["itemIds"] = trip_items.get(trip.get("id"), [])

    events = [decode(row["data_json"], {}) for row in connection.execute(
        "SELECT data_json FROM events WHERE household_id = ? ORDER BY occurred_at DESC, rowid DESC", (HOUSEHOLD_ID,)
    )]
    plans = [decode(row["data_json"], {}) for row in connection.execute(
        "SELECT data_json FROM meal_plans WHERE household_id = ? ORDER BY day, id", (HOUSEHOLD_ID,)
    )]
    return {
        "household": {"name": household["name"] if household else "Our home", "members": members},
        "ingredients": ingredients,
        "recipes": recipes,
        "folders": folders,
        "shoppingItems": shopping_items,
        "trips": trips,
        "stores": stores,
        "events": events,
        "plans": plans,
    }


def write_state(connection: sqlite3.Connection, payload: dict) -> None:
    household = payload.get("household") if isinstance(payload.get("household"), dict) else {}
    connection.execute(
        "INSERT INTO households(id, name, created_at) VALUES (?, ?, CURRENT_TIMESTAMP) "
        "ON CONFLICT(id) DO UPDATE SET name = excluded.name",
        (HOUSEHOLD_ID, str(household.get("name") or "Our home")),
    )

    connection.execute("DELETE FROM meal_plans WHERE household_id = ?", (HOUSEHOLD_ID,))
    connection.execute("DELETE FROM events WHERE household_id = ?", (HOUSEHOLD_ID,))
    connection.execute("DELETE FROM shopping_trip_items WHERE trip_id IN (SELECT id FROM shopping_trips WHERE household_id = ?)", (HOUSEHOLD_ID,))
    connection.execute("DELETE FROM shopping_items WHERE household_id = ?", (HOUSEHOLD_ID,))
    connection.execute("DELETE FROM shopping_trips WHERE household_id = ?", (HOUSEHOLD_ID,))
    connection.execute("DELETE FROM recipe_ingredients WHERE recipe_id IN (SELECT id FROM recipes WHERE household_id = ?)", (HOUSEHOLD_ID,))
    connection.execute("DELETE FROM recipes WHERE household_id = ?", (HOUSEHOLD_ID,))
    connection.execute("DELETE FROM store_ingredient_locations WHERE store_id IN (SELECT id FROM stores WHERE household_id = ?)", (HOUSEHOLD_ID,))
    connection.execute("DELETE FROM ingredients WHERE household_id = ?", (HOUSEHOLD_ID,))
    connection.execute("DELETE FROM stores WHERE household_id = ?", (HOUSEHOLD_ID,))
    connection.execute("DELETE FROM folders WHERE household_id = ?", (HOUSEHOLD_ID,))
    connection.execute("DELETE FROM household_members WHERE household_id = ?", (HOUSEHOLD_ID,))

    for index, name in enumerate(household.get("members") or []):
        display_name = str(name).strip()
        if not display_name:
            continue
        normalized = re.sub(r"[^a-z0-9]+", "-", display_name.lower()).strip("-") or f"member-{index}"
        user = connection.execute("SELECT username FROM users WHERE username = ?", (display_name.lower(),)).fetchone()
        connection.execute(
            "INSERT OR IGNORE INTO household_members(id, household_id, username, display_name, role, created_at) "
            "VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)",
            (f"member-{normalized}", HOUSEHOLD_ID, user["username"] if user else None, display_name, "owner" if index == 0 else "member"),
        )

    ingredients = [entry for entry in payload.get("ingredients", []) if isinstance(entry, dict) and entry.get("id")]
    ingredient_ids = {entry["id"] for entry in ingredients}
    for entry in ingredients:
        data = {key: value for key, value in entry.items() if key != "storeLocations"}
        connection.execute(
            "INSERT INTO ingredients(id, household_id, name, default_unit, staple, parent_id, data_json) VALUES (?, ?, ?, ?, ?, NULL, ?)",
            (entry["id"], HOUSEHOLD_ID, str(entry.get("name") or ""), str(entry.get("defaultUnit") or entry.get("unit") or ""), int(bool(entry.get("staple"))), encode(data)),
        )
    for entry in ingredients:
        parent_id = entry.get("parentId") if entry.get("parentId") in ingredient_ids else None
        if parent_id:
            connection.execute("UPDATE ingredients SET parent_id = ? WHERE id = ?", (parent_id, entry["id"]))

    recipes = [entry for entry in payload.get("recipes", []) if isinstance(entry, dict) and entry.get("id")]
    recipe_ids = {entry["id"] for entry in recipes}
    for entry in recipes:
        data = {key: value for key, value in entry.items() if key != "ingredients"}
        connection.execute(
            "INSERT INTO recipes(id, household_id, name, servings, data_json) VALUES (?, ?, ?, ?, ?)",
            (entry["id"], HOUSEHOLD_ID, str(entry.get("name") or ""), int(entry.get("servings") or 1), encode(data)),
        )
    for recipe in recipes:
        for position, ingredient in enumerate(recipe.get("ingredients", [])):
            if not isinstance(ingredient, dict):
                continue
            data = dict(ingredient)
            ingredient_id = data.get("ingredientId")
            if ingredient_id not in ingredient_ids:
                ingredient_id = None
            connection.execute(
                "INSERT INTO recipe_ingredients(recipe_id, position, ingredient_id, amount, unit, notes, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (recipe["id"], position, ingredient_id, ingredient.get("amount"), str(ingredient.get("unit") or ""), str(ingredient.get("notes") or ""), encode(data)),
            )

    folders = [entry for entry in payload.get("folders", []) if isinstance(entry, dict) and entry.get("id")]
    folder_ids = {entry["id"] for entry in folders}
    for position, entry in enumerate(folders):
        connection.execute(
            "INSERT INTO folders(id, household_id, name, position, auto_clean, data_json) VALUES (?, ?, ?, ?, ?, ?)",
            (entry["id"], HOUSEHOLD_ID, str(entry.get("name") or ""), position, int(entry.get("autoClean") is not False), encode(entry)),
        )

    stores = [entry for entry in payload.get("stores", []) if isinstance(entry, dict) and entry.get("id")]
    store_ids = {entry["id"] for entry in stores}
    for entry in stores:
        connection.execute(
            "INSERT INTO stores(id, household_id, name, ratio, data_json) VALUES (?, ?, ?, ?, ?)",
            (entry["id"], HOUSEHOLD_ID, str(entry.get("name") or ""), float(entry.get("ratio") or 1), encode(entry)),
        )
    for ingredient in ingredients:
        for store_id, location in (ingredient.get("storeLocations") or {}).items():
            if store_id not in store_ids or not isinstance(location, dict):
                continue
            try:
                x, y = float(location["x"]), float(location["y"])
            except (KeyError, TypeError, ValueError):
                continue
            connection.execute(
                "INSERT INTO store_ingredient_locations(store_id, ingredient_id, x, y, data_json) VALUES (?, ?, ?, ?, ?)",
                (store_id, ingredient["id"], x, y, encode(location)),
            )

    shopping_items = [entry for entry in payload.get("shoppingItems", []) if isinstance(entry, dict) and entry.get("id")]
    shopping_item_ids = {entry["id"] for entry in shopping_items}
    for position, entry in enumerate(shopping_items):
        folder_id = entry.get("folderId") if entry.get("folderId") in folder_ids else None
        ingredient_id = entry.get("ingredientId") if entry.get("ingredientId") in ingredient_ids else None
        connection.execute(
            "INSERT INTO shopping_items(id, household_id, ingredient_id, folder_id, name, amount, unit, notes, checked, position, data_json) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (entry["id"], HOUSEHOLD_ID, ingredient_id, folder_id, str(entry.get("name") or ""), entry.get("amount"), str(entry.get("unit") or ""), str(entry.get("notes") or ""), int(bool(entry.get("checked"))), position, encode(entry)),
        )

    trips = [entry for entry in payload.get("trips", []) if isinstance(entry, dict) and entry.get("id")]
    for trip in trips:
        data = {key: value for key, value in trip.items() if key != "itemIds"}
        store_id = trip.get("storeId") if trip.get("storeId") in store_ids else None
        connection.execute(
            "INSERT INTO shopping_trips(id, household_id, store_id, name, completed_at, data_json) VALUES (?, ?, ?, ?, ?, ?)",
            (trip["id"], HOUSEHOLD_ID, store_id, str(trip.get("name") or ""), trip.get("completedAt"), encode(data)),
        )
        for position, item_id in enumerate(dict.fromkeys(trip.get("itemIds") or [])):
            if not isinstance(item_id, str):
                continue
            item = next((candidate for candidate in shopping_items if candidate["id"] == item_id), None)
            connection.execute(
                "INSERT INTO shopping_trip_items(trip_id, item_id, position, item_snapshot) VALUES (?, ?, ?, ?)",
                (trip["id"], item_id, position, encode(item) if item else None),
            )

    for entry in payload.get("events", []):
        if not isinstance(entry, dict) or not entry.get("id"):
            continue
        ingredient_id = entry.get("ingredientId") if entry.get("ingredientId") in ingredient_ids else None
        connection.execute(
            "INSERT INTO events(id, household_id, ingredient_id, name, detail, occurred_at, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (entry["id"], HOUSEHOLD_ID, ingredient_id, str(entry.get("name") or ""), str(entry.get("detail") or ""), str(entry.get("at") or ""), encode(entry)),
        )

    for plan in payload.get("plans", []):
        if not isinstance(plan, dict):
            continue
        recipe_id = plan.get("recipeId") if plan.get("recipeId") in recipe_ids else None
        connection.execute(
            "INSERT INTO meal_plans(household_id, recipe_id, day, servings, data_json) VALUES (?, ?, ?, ?, ?)",
            (HOUSEHOLD_ID, recipe_id, str(plan.get("day") or ""), plan.get("servings"), encode(plan)),
        )
