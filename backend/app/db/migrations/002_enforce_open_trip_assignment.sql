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
