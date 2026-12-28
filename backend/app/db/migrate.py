import argparse
import os
import sqlite3
from pathlib import Path

from app.db.database import Database


def main() -> None:
    parser = argparse.ArgumentParser(description="Apply pending Terrarium SQLite migrations.")
    parser.add_argument("--database", default=os.getenv("DATABASE_PATH", "/data/household.sqlite3"))
    args = parser.parse_args()
    database = Database(str(Path(args.database)))
    before = set()
    if Path(args.database).exists():
        with database.read() as connection:
            try:
                before = {row["version"] for row in connection.execute("SELECT version FROM schema_migrations")}
            except sqlite3.OperationalError:
                before = set()
    database.initialize()
    with database.read() as connection:
        applied = connection.execute("SELECT version, name FROM schema_migrations ORDER BY version").fetchall()
    pending = [row for row in applied if row["version"] not in before]
    if pending:
        for row in pending:
            print(f"Applied {row['version']:03d}: {row['name']}")
    else:
        print(f"Database is current ({len(applied)} migration(s) applied).")


if __name__ == "__main__":
    main()
