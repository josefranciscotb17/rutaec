/* Rutas destacadas (HU-40, HU-51): la cooperativa compra espacios al Administrador y elige qué rutas destacar.
   El cupo es la suma de los espacios de las compras vigentes (máximo 20). */
const { db } = require('../db');
const { today } = require('./util');

/** Recalcula el cupo de una cooperativa (o de todas). Si una compra venció y sobran destacadas, se quitan las más recientes. */
function refreshFeatured(cid) {
  const t = today();
  const coops = cid ? [{ id: cid }] : db.prepare('SELECT id FROM cooperatives').all();
  for (const c of coops) {
    const slots = db.prepare('SELECT COALESCE(SUM(slots),0) s FROM featured_purchases WHERE coop_id=? AND starts_on<=? AND ends_on>=?').get(c.id, t, t).s;
    const limit = Math.min(20, slots);
    const items = db.prepare('SELECT frequency_id FROM featured_routes WHERE coop_id=? ORDER BY created_at, frequency_id').all(c.id);
    for (const extra of items.slice(limit)) db.prepare('DELETE FROM featured_routes WHERE coop_id=? AND frequency_id=?').run(c.id, extra.frequency_id);
    db.prepare('UPDATE cooperatives SET featured_limit=? WHERE id=? AND featured_limit<>?').run(limit, c.id, limit);
  }
}
/** Compras de una cooperativa, con su estado (vigente, futura o vencida) */
function purchases(cid) {
  const t = today();
  return db.prepare('SELECT p.*, u.nombres || \' \' || u.apellidos AS created_by_name FROM featured_purchases p LEFT JOIN users u ON u.id=p.created_by WHERE p.coop_id=? ORDER BY p.starts_on DESC, p.id DESC').all(cid)
    .map((p) => ({ ...p, state: p.ends_on < t ? 'VENCIDA' : p.starts_on > t ? 'FUTURA' : 'VIGENTE' }));
}
module.exports = { refreshFeatured, purchases };
