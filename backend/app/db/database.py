import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator


class Database:
    def __init__(self, path: str):
        self.path = path
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.migrations_path = Path(__file__).with_name("migrations")

    def connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.path, timeout=30, isolation_level="DEFERRED")
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA busy_timeout=30000")
        return connection

    def initialize(self) -> None:
        migration_files = sorted(self.migrations_path.glob("[0-9][0-9][0-9]_*.sql"))
        connection = self.connect()
        try:
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute(
                "CREATE TABLE IF NOT EXISTS schema_migrations "
                "(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)"
            )
            applied = {row["version"] for row in connection.execute("SELECT version FROM schema_migrations")}
            for path in migration_files:
                version = int(path.name.split("_", 1)[0])
                if version in applied:
                    continue
                sql = path.read_text(encoding="utf-8")
                escaped_name = path.name.replace("'", "''")
                escaped_time = datetime.now(timezone.utc).isoformat().replace("'", "''")
                connection.executescript(
                    "BEGIN IMMEDIATE;\n"
                    + sql
                    + f"\nINSERT INTO schema_migrations(version, name, applied_at) VALUES ({version}, '{escaped_name}', '{escaped_time}');\nCOMMIT;"
                )
            self.seed(connection)
            connection.commit()
        finally:
            connection.close()
        Path(self.path).chmod(0o600)

    @staticmethod
    def seed(connection: sqlite3.Connection) -> None:
        now = datetime.now(timezone.utc).isoformat()
        connection.execute(
            "INSERT OR IGNORE INTO households(id, name, created_at) VALUES ('household-main', 'Our home', ?)",
            (now,),
        )
        connection.execute(
            "INSERT OR IGNORE INTO folders(id, household_id, name, position, auto_clean, data_json) "
            "VALUES ('folder-general', 'household-main', 'General', 0, 1, ?)",
            (json.dumps({"id": "folder-general", "name": "General", "autoClean": True}),),
        )

    @contextmanager
    def transaction(self, immediate: bool = False) -> Iterator[sqlite3.Connection]:
        connection = self.connect()
        try:
            connection.execute("BEGIN IMMEDIATE" if immediate else "BEGIN")
            yield connection
            connection.commit()
        except BaseException:
            connection.rollback()
            raise
        finally:
            connection.close()

    @contextmanager
    def read(self) -> Iterator[sqlite3.Connection]:
        connection = self.connect()
        try:
            yield connection
        finally:
            connection.close()
