-- 004 · Plantilla dinámica de asientos, baño, galería de fotos y datos de la cooperativa (HU-37, HU-38).
ALTER TABLE bus_seats ADD COLUMN kind TEXT NOT NULL DEFAULT 'NORMAL' CHECK (kind IN ('NORMAL','VIP','DISCAPACIDAD','TRIPULACION','BLOQUEADO'));
UPDATE bus_seats SET kind = 'VIP' WHERE seat_type_id IN (SELECT id FROM seat_types WHERE name = 'VIP');
UPDATE bus_seats SET kind = 'BLOQUEADO' WHERE sellable = 0;
ALTER TABLE buses ADD COLUMN has_bathroom INTEGER NOT NULL DEFAULT 0 CHECK (has_bathroom IN (0,1));
ALTER TABLE seat_templates ADD COLUMN has_bathroom INTEGER NOT NULL DEFAULT 0 CHECK (has_bathroom IN (0,1));
ALTER TABLE seat_templates ADD COLUMN locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0,1));

CREATE TABLE IF NOT EXISTS bus_photos (
  id INTEGER PRIMARY KEY, bus_id INTEGER NOT NULL REFERENCES buses(id) ON DELETE CASCADE,
  url TEXT NOT NULL, ord INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bus_photos ON bus_photos(bus_id, ord);
INSERT INTO bus_photos(bus_id, url, ord) SELECT id, photo, 0 FROM buses WHERE photo IS NOT NULL AND photo <> '';
-- buses.photo se conserva como foto de portada para no romper public.js ni core.seatMap

ALTER TABLE cooperatives ADD COLUMN secondary_color TEXT CHECK (secondary_color IS NULL OR secondary_color GLOB '#[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]');
ALTER TABLE cooperatives ADD COLUMN whatsapp TEXT;
ALTER TABLE cooperatives ADD COLUMN facebook TEXT;
ALTER TABLE cooperatives ADD COLUMN instagram TEXT;
ALTER TABLE cooperatives ADD COLUMN tiktok TEXT;
ALTER TABLE cooperatives ADD COLUMN support_email TEXT;
ALTER TABLE cooperatives ADD COLUMN support_phone TEXT;

-- Todo bus pertenece a un grupo (Módulo 1). Se usa disparador para no reconstruir buses (la referencian 6 tablas).
INSERT INTO bus_groups(coop_id, name, description)
  SELECT DISTINCT coop_id, 'General', 'Creado por la migración 004 para buses sin grupo' FROM buses
  WHERE group_id IS NULL AND NOT EXISTS (SELECT 1 FROM bus_groups g WHERE g.coop_id = buses.coop_id AND g.name = 'General');
UPDATE buses SET group_id = (SELECT g.id FROM bus_groups g WHERE g.coop_id = buses.coop_id AND g.name = 'General') WHERE group_id IS NULL;
CREATE TRIGGER IF NOT EXISTS buses_group_ins BEFORE INSERT ON buses
  WHEN NEW.group_id IS NULL OR NOT EXISTS (SELECT 1 FROM bus_groups g WHERE g.id = NEW.group_id AND g.coop_id = NEW.coop_id)
  BEGIN SELECT RAISE(ABORT, 'El bus debe pertenecer a un grupo de su misma cooperativa'); END;
CREATE TRIGGER IF NOT EXISTS buses_group_upd BEFORE UPDATE OF group_id, coop_id ON buses
  WHEN NEW.group_id IS NULL OR NOT EXISTS (SELECT 1 FROM bus_groups g WHERE g.id = NEW.group_id AND g.coop_id = NEW.coop_id)
  BEGIN SELECT RAISE(ABORT, 'El bus debe pertenecer a un grupo de su misma cooperativa'); END;
