-- 003 · Ventanilla global (HU-48). El oficinista vende y valida pagos de TODAS las cooperativas.
-- El oficinista deja de pertenecer a una cooperativa y a una oficina de cooperativa; lo crea el Administrador.
-- La base lo garantiza con dos disparadores (el CHECK de users no se toca para no reconstruir la tabla otra vez).
INSERT INTO audit_logs(action, entity, entity_id, before, after, created_at)
  SELECT 'migrate_office_global', 'users', id, 'coop_id=' || coop_id, 'coop_id=NULL', datetime('now') FROM users WHERE role = 'OFFICE' AND coop_id IS NOT NULL;
UPDATE users SET coop_id = NULL, office_id = NULL WHERE role = 'OFFICE';

CREATE TRIGGER IF NOT EXISTS trg_office_global_ins BEFORE INSERT ON users
  WHEN NEW.role = 'OFFICE' AND NEW.coop_id IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'OFFICE_GLOBAL: el oficinista atiende a todas las cooperativas y no pertenece a ninguna'); END;
CREATE TRIGGER IF NOT EXISTS trg_office_global_upd BEFORE UPDATE OF role, coop_id ON users
  WHEN NEW.role = 'OFFICE' AND NEW.coop_id IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'OFFICE_GLOBAL: el oficinista atiende a todas las cooperativas y no pertenece a ninguna'); END;
