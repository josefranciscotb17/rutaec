-- 005 · Frecuencias por grupo, resolución ANT obligatoria y paradas por día (HU-39).
-- Los descansos por bus y día (bus_rest_days) quedaron fuera de la v0.6.0 por decisión del comité.
-- Las frecuencias sin resolución quedan con 'PENDIENTE-<id>' e inactivas para que la cooperativa las complete.
CREATE TABLE frequencies_new (
  id INTEGER PRIMARY KEY, coop_id INTEGER NOT NULL REFERENCES cooperatives(id),
  group_id INTEGER NOT NULL REFERENCES bus_groups(id),
  origin_terminal_id INTEGER NOT NULL REFERENCES terminals(id), dest_terminal_id INTEGER NOT NULL REFERENCES terminals(id),
  depart_time TEXT NOT NULL, duration_min INTEGER NOT NULL DEFAULT 240,
  kind TEXT NOT NULL DEFAULT 'DIRECTA' CHECK (kind IN ('DIRECTA','CON_PARADAS')),
  resolution_number TEXT NOT NULL CHECK (length(trim(resolution_number)) >= 5), resolution_date TEXT,
  days TEXT NOT NULL DEFAULT '1111111', active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(coop_id, origin_terminal_id, dest_terminal_id, depart_time)
);
INSERT INTO bus_groups(coop_id, name, description)
  SELECT DISTINCT f.coop_id, 'General', 'Creado por la migración 005 para frecuencias sin grupo' FROM frequencies f
  WHERE NOT EXISTS (SELECT 1 FROM bus_groups g WHERE g.coop_id = f.coop_id);
INSERT INTO frequencies_new (id, coop_id, group_id, origin_terminal_id, dest_terminal_id, depart_time, duration_min, kind, resolution_number, resolution_date, days, active)
SELECT f.id, f.coop_id, (SELECT MIN(g.id) FROM bus_groups g WHERE g.coop_id = f.coop_id),
  f.origin_terminal_id, f.dest_terminal_id, f.depart_time, f.duration_min, f.kind,
  CASE WHEN length(trim(COALESCE(f.resolution_number, ''))) >= 5 THEN f.resolution_number ELSE 'PENDIENTE-' || f.id END,
  f.resolution_date, f.days,
  CASE WHEN length(trim(COALESCE(f.resolution_number, ''))) >= 5 THEN f.active ELSE 0 END
FROM frequencies f;
DROP TABLE frequencies;
ALTER TABLE frequencies_new RENAME TO frequencies;
CREATE INDEX IF NOT EXISTS idx_freq_group ON frequencies(group_id, active);

ALTER TABLE frequency_stops ADD COLUMN days TEXT NOT NULL DEFAULT '1111111' CHECK (days GLOB '[01][01][01][01][01][01][01]');
