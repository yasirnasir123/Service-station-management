-- Run this AFTER migrations, as the database administrator.
-- Only pending, uninvoiced service lines can be removed through the application.
GRANT DELETE ON service_station.BookingService TO 'station_app'@'localhost';
