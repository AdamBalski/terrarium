PRAGMA foreign_keys = ON;

DROP TABLE IF EXISTS user_preferences;
DROP TABLE IF EXISTS users;

CREATE TABLE IF NOT EXISTS users (
    username TEXT PRIMARY KEY,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_preferences (
    username TEXT PRIMARY KEY REFERENCES users(username) ON DELETE CASCADE,
    preferences TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS households (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS household_members (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    username TEXT REFERENCES users(username) ON DELETE SET NULL,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    created_at TEXT NOT NULL,
    UNIQUE (household_id, username)
);
CREATE INDEX IF NOT EXISTS household_members_household_idx ON household_members(household_id);

CREATE TABLE IF NOT EXISTS ingredients (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    default_unit TEXT NOT NULL DEFAULT '',
    staple INTEGER NOT NULL DEFAULT 0,
    parent_id TEXT REFERENCES ingredients(id) ON DELETE SET NULL,
    data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ingredients_household_name_idx ON ingredients(household_id, name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS ingredients_parent_idx ON ingredients(parent_id);

CREATE TABLE IF NOT EXISTS recipes (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    servings INTEGER NOT NULL DEFAULT 1,
    data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS recipes_household_name_idx ON recipes(household_id, name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS recipe_ingredients (
    recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    ingredient_id TEXT REFERENCES ingredients(id) ON DELETE SET NULL,
    amount REAL,
    unit TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    data_json TEXT NOT NULL,
    PRIMARY KEY (recipe_id, position)
);
CREATE INDEX IF NOT EXISTS recipe_ingredients_ingredient_idx ON recipe_ingredients(ingredient_id);

CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    auto_clean INTEGER NOT NULL DEFAULT 1,
    data_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stores (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    ratio REAL NOT NULL DEFAULT 1.0,
    data_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shopping_trips (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    store_id TEXT REFERENCES stores(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    completed_at TEXT,
    data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS shopping_trips_household_idx ON shopping_trips(household_id, completed_at);

CREATE TABLE IF NOT EXISTS shopping_items (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    ingredient_id TEXT REFERENCES ingredients(id) ON DELETE SET NULL,
    folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    amount REAL,
    unit TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    checked INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS shopping_items_household_idx ON shopping_items(household_id, folder_id, position);
CREATE INDEX IF NOT EXISTS shopping_items_ingredient_idx ON shopping_items(ingredient_id);

CREATE TABLE IF NOT EXISTS shopping_trip_items (
    trip_id TEXT NOT NULL REFERENCES shopping_trips(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    item_snapshot TEXT,
    PRIMARY KEY (trip_id, item_id)
);
CREATE INDEX IF NOT EXISTS shopping_trip_items_item_idx ON shopping_trip_items(item_id);
CREATE TRIGGER IF NOT EXISTS shopping_trip_items_one_open_trip
BEFORE INSERT ON shopping_trip_items
WHEN (SELECT completed_at FROM shopping_trips WHERE id = NEW.trip_id) IS NULL
 AND EXISTS (
     SELECT 1 FROM shopping_trip_items existing
     JOIN shopping_trips trip ON trip.id = existing.trip_id
     WHERE existing.item_id = NEW.item_id AND trip.completed_at IS NULL
 )
BEGIN
    SELECT RAISE(ABORT, 'shopping item is already assigned to an open trip');
END;

CREATE TABLE IF NOT EXISTS store_ingredient_locations (
    store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
    x REAL NOT NULL,
    y REAL NOT NULL,
    data_json TEXT NOT NULL,
    PRIMARY KEY (store_id, ingredient_id)
);

CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    ingredient_id TEXT REFERENCES ingredients(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    occurred_at TEXT NOT NULL,
    data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_household_time_idx ON events(household_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS meal_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    recipe_id TEXT REFERENCES recipes(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    servings INTEGER,
    data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS meal_plans_household_day_idx ON meal_plans(household_id, day);

DROP TABLE IF EXISTS app_state;
