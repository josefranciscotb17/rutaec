-- 006 · Rutas destacadas con cupo por cooperativa (HU-40).
ALTER TABLE cooperatives ADD COLUMN featured_limit INTEGER NOT NULL DEFAULT 0 CHECK (featured_limit BETWEEN 0 AND 20);
CREATE TABLE IF NOT EXISTS featured_routes (
  coop_id INTEGER NOT NULL REFERENCES cooperatives(id),
  frequency_id INTEGER NOT NULL REFERENCES frequencies(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (coop_id, frequency_id)
);
-- La regla del cupo también vive en la base, no solo en el código
CREATE TRIGGER IF NOT EXISTS featured_limit_ins BEFORE INSERT ON featured_routes
  WHEN (SELECT COUNT(*) FROM featured_routes WHERE coop_id = NEW.coop_id) >= (SELECT featured_limit FROM cooperatives WHERE id = NEW.coop_id)
  BEGIN SELECT RAISE(ABORT, 'FEATURED_LIMIT'); END;
CREATE TRIGGER IF NOT EXISTS featured_same_coop BEFORE INSERT ON featured_routes
  WHEN NOT EXISTS (SELECT 1 FROM frequencies f WHERE f.id = NEW.frequency_id AND f.coop_id = NEW.coop_id)
  BEGIN SELECT RAISE(ABORT, 'La frecuencia no pertenece a la cooperativa'); END;
