-- 009 · Devoluciones en caja al anular boletos pagados en efectivo (HU-51).
-- Sin esta tabla, la caja esperaba el efectivo de un boleto anulado y devuelto, y el cierre no cuadraba.
CREATE TABLE IF NOT EXISTS cash_refunds (
  id INTEGER PRIMARY KEY,
  cash_session_id INTEGER NOT NULL REFERENCES cash_sessions(id),
  ticket_id INTEGER NOT NULL UNIQUE REFERENCES tickets(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
ALTER TABLE tickets ADD COLUMN voided_at TEXT;
