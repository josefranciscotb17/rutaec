-- 010 · Compras de espacios para rutas destacadas (HU-51).
-- La cooperativa compra espacios al Administrador; el cupo (cooperatives.featured_limit) pasa a ser
-- la suma de los espacios de las compras vigentes. El disparador de 006 sigue aplicando el cupo.
CREATE TABLE IF NOT EXISTS featured_purchases (
  id INTEGER PRIMARY KEY,
  coop_id INTEGER NOT NULL REFERENCES cooperatives(id),
  slots INTEGER NOT NULL CHECK (slots BETWEEN 1 AND 20),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL,
  note TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  CHECK (ends_on >= starts_on)
);
CREATE INDEX IF NOT EXISTS idx_featured_purchases_coop ON featured_purchases(coop_id, ends_on);
-- El cupo que ya existía se conserva como una compra de un año sin valor, para no quitar destacadas vigentes
INSERT INTO featured_purchases(coop_id, slots, amount_cents, starts_on, ends_on, note, created_at)
  SELECT id, featured_limit, 0, date('now', '-5 hours'), date('now', '-5 hours', '+365 days'), 'Cupo asignado antes del registro de compras', datetime('now', '-5 hours')
  FROM cooperatives WHERE featured_limit > 0;
