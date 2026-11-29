-- 008 · Parada real de abordaje en ventas y escaneos en ruta (HU-42).
ALTER TABLE tickets ADD COLUMN boarding_ord INTEGER;
ALTER TABLE scan_events ADD COLUMN stop_ord INTEGER;
