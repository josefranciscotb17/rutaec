/** Administración global (SUPERADMIN). */
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { db } = require('../db');
const S = require('../lib/settings');
const { requireRole } = require('../lib/auth');
const { audit, notifyRole } = require('../lib/notify');
const { refreshFeatured, purchases } = require('../lib/featured');
const { imageUpload, saveImage } = require('../lib/upload');
const { httpError, validEmail, validRuc, validCedula, randCode, today, addDays, nowLocal, phoneOpt, nameReq, opt, validUrl, MSG } = require('../lib/util');

const sa = requireRole('SUPERADMIN');
const need = (v, m) => { if (v === undefined || v === null || String(v).trim() === '') throw httpError(400, m); };

/* ---- Ajustes del sitio (marca, redes, políticas, reglas de negocio) ---- */
router.get('/admin/settings', sa, (req, res) => res.json(S.all()));
router.put('/admin/settings', sa, (req, res) => {
  const before = S.all(), b = req.body || {}, allowed = Object.keys(S.DEFAULTS);
  const num = ['reserve_minutes', 'cash_hold_minutes', 'review_grace_minutes', 'max_seats', 'online_cutoff_minutes', 'review_max_minutes', 'terminal_fee_cents', 'discount_minor_pct', 'discount_senior_pct', 'discount_disability_pct', 'senior_age', 'driver_price_min_pct', 'driver_price_max_pct'];
  for (const k of Object.keys(b)) {
    if (!allowed.includes(k)) continue;
    let v = b[k];
    if (num.includes(k)) { v = Math.round(+v); if (!(v >= 0)) throw httpError(400, `Valor inválido para ${k}`); }
    if (/_color$/.test(k) && !/^#[0-9a-fA-F]{6}$/.test(v)) throw httpError(400, 'Los colores deben ser #RRGGBB');
    // HU-51: contacto y redes del sitio con el mismo formato que en el resto de la app
    if (['whatsapp', 'support_phone'].includes(k)) v = phoneOpt(v, k === 'whatsapp' ? 'El WhatsApp' : 'El teléfono de soporte') || '';
    if (k === 'support_email' && v && !validEmail(v)) throw httpError(400, `El correo de soporte ${MSG.email}`);
    if (['facebook', 'instagram', 'tiktok', 'twitter', 'youtube', 'website'].includes(k)) v = opt(v, validUrl, `${k}: ${MSG.url}`) || '';
    S.set(k, v);
  }
  if (S.get('driver_price_min_pct') > S.get('driver_price_max_pct')) throw httpError(400, 'El precio mínimo del chofer no puede superar el máximo');
  audit(req, 'update', 'settings', null, null, Object.keys(b));
  res.json(S.all());
});
router.post('/admin/logo', sa, imageUpload, (req, res) => { const u = saveImage(req.file); S.set('logo', u); audit(req, 'update', 'settings', 'logo'); res.json({ logo: u }); });

/* ---- Cooperativas ---- */
router.get('/admin/cooperatives', sa, (req, res) => { refreshFeatured(); res.json(db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM buses WHERE coop_id=c.id) buses, (SELECT COUNT(*) FROM users WHERE coop_id=c.id) users, (SELECT COUNT(*) FROM featured_routes WHERE coop_id=c.id) featured_used FROM cooperatives c ORDER BY c.name`).all()); });
router.post('/admin/cooperatives', sa, (req, res) => {
  const b = req.body || {}; need(b.name, 'Indica el nombre'); need(b.ruc, 'Indica el RUC de la cooperativa');
  b.phone = phoneOpt(b.phone, 'El teléfono de la cooperativa'); if (b.email && !validEmail(b.email)) throw httpError(400, `El correo ${MSG.email}`); // HU-51
  if (b.admin && b.admin.email) { if (b.admin.nombres) nameReq(b.admin.nombres, 'Nombres del administrador:'); if (b.admin.apellidos) nameReq(b.admin.apellidos, 'Apellidos del administrador:'); }
  if (!validRuc(b.ruc)) throw httpError(400, 'RUC inválido (13 dígitos terminados en 001)');
  if (b.color && !/^#[0-9a-fA-F]{6}$/.test(b.color)) throw httpError(400, 'El color debe tener el formato #RRGGBB');
  if (db.prepare('SELECT 1 FROM cooperatives WHERE lower(trim(name))=lower(trim(?))').get(b.name)) throw httpError(409, 'Ya existe una cooperativa con ese nombre');
  const admin = b.admin || {};
  if (admin.email && !validEmail(admin.email)) throw httpError(400, 'Correo del administrador inválido');
  let pass = null, id;
  db.transaction(() => {
    id = db.prepare('INSERT INTO cooperatives(ruc,name,short_name,color,phone,email,address) VALUES(?,?,?,?,?,?,?)').run(b.ruc || null, b.name.trim(), b.short_name || b.name.trim(), b.color || '#134074', b.phone || null, b.email || null, b.address || null).lastInsertRowid;
    for (const n of [['Normal', 100], ['VIP', 130], ['Piso superior', 100]]) db.prepare('INSERT INTO seat_types(coop_id,name,factor_pct) VALUES(?,?,?)').run(id, n[0], n[1]);
    if (admin.email) {
      pass = randCode(8);
      db.prepare("INSERT INTO users(email,nombres,apellidos,password_hash,role,coop_id,must_change) VALUES(?,?,?,?,'COOP_ADMIN',?,1)").run(admin.email.toLowerCase(), admin.nombres || 'Administrador', admin.apellidos || b.name, bcrypt.hashSync(pass, 10), id);
    }
  })();
  audit(req, 'create', 'cooperatives', id, null, { name: b.name });
  res.status(201).json({ id, admin_temp_password: pass });
});
/* Rutas destacadas (HU-40, HU-51): la cooperativa compra espacios al Administrador; el cupo sale de las compras vigentes */
router.get('/admin/cooperatives/:id/featured-purchases', sa, (req, res) => {
  const c = db.prepare('SELECT id FROM cooperatives WHERE id=?').get(+req.params.id); if (!c) throw httpError(404, 'Cooperativa no encontrada');
  refreshFeatured(c.id); res.json(purchases(c.id));
});
router.post('/admin/cooperatives/:id/featured-purchases', sa, (req, res) => {
  const c = db.prepare('SELECT * FROM cooperatives WHERE id=?').get(+req.params.id); if (!c) throw httpError(404, 'Cooperativa no encontrada');
  const b = req.body || {}, slots = Math.round(+b.slots), cents = Math.round(+b.amount_cents), D = /^\d{4}-\d{2}-\d{2}$/;
  if (!(slots >= 1 && slots <= 20)) throw httpError(400, 'Los espacios deben estar entre 1 y 20');
  if (!(cents >= 0)) throw httpError(400, 'Indica el valor pagado');
  if (!D.test(b.starts_on || '') || !D.test(b.ends_on || '') || b.ends_on < b.starts_on) throw httpError(400, 'Fechas inválidas: «hasta» no puede ser antes de «desde»');
  const t = today(), overlap = db.prepare('SELECT COALESCE(SUM(slots),0) s FROM featured_purchases WHERE coop_id=? AND starts_on<=? AND ends_on>=?').get(c.id, b.ends_on, b.starts_on).s;
  if (overlap + slots > 20) throw httpError(400, `Con esta compra la cooperativa tendría ${overlap + slots} espacios a la vez: el máximo es 20`);
  const id = db.prepare('INSERT INTO featured_purchases(coop_id,slots,amount_cents,starts_on,ends_on,note,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)').run(c.id, slots, cents, b.starts_on, b.ends_on, String(b.note || '').trim() || null, req.user.id, nowLocal()).lastInsertRowid;
  refreshFeatured(c.id);
  audit(req, 'create', 'featured_purchases', id, null, { coop: c.name, slots, amount_cents: cents, starts_on: b.starts_on, ends_on: b.ends_on });
  if (b.starts_on <= t) notifyRole(c.id, ['COOP_ADMIN'], 'Espacios para rutas destacadas', `Tienes ${db.prepare('SELECT featured_limit l FROM cooperatives WHERE id=?').get(c.id).l} espacio(s) vigente(s) hasta el ${b.ends_on}. Elige tus rutas en «Rutas destacadas».`, '#/coop/featured');
  res.status(201).json(purchases(c.id));
});
router.delete('/admin/featured-purchases/:id', sa, (req, res) => {
  const p = db.prepare('SELECT * FROM featured_purchases WHERE id=?').get(+req.params.id); if (!p) throw httpError(404, 'Compra no encontrada');
  db.prepare('DELETE FROM featured_purchases WHERE id=?').run(p.id); refreshFeatured(p.coop_id);
  audit(req, 'delete', 'featured_purchases', p.id, p); res.json(purchases(p.coop_id));
});
router.put('/admin/cooperatives/:id', sa, (req, res) => {
  const c = db.prepare('SELECT * FROM cooperatives WHERE id=?').get(+req.params.id); if (!c) throw httpError(404, 'No encontrada');
  const b = { ...c, ...req.body };
  if (b.ruc && !validRuc(b.ruc)) throw httpError(400, 'RUC inválido');
  if (req.body.phone !== undefined) b.phone = phoneOpt(b.phone, 'El teléfono de la cooperativa'); // HU-51
  if (req.body.email && !validEmail(b.email)) throw httpError(400, `El correo ${MSG.email}`);
  if (b.color && !/^#[0-9a-fA-F]{6}$/.test(b.color)) throw httpError(400, 'El color debe tener el formato #RRGGBB');
  if (db.prepare('SELECT 1 FROM cooperatives WHERE lower(trim(name))=lower(trim(?)) AND id<>?').get(b.name, c.id)) throw httpError(409, 'Ya existe una cooperativa con ese nombre');
  db.prepare('UPDATE cooperatives SET ruc=?,name=?,short_name=?,color=?,phone=?,email=?,address=?,active=? WHERE id=?').run(b.ruc, b.name, b.short_name, b.color, b.phone, b.email, b.address, b.active ? 1 : 0, c.id);
  audit(req, 'update', 'cooperatives', c.id, c, req.body); res.json({ ok: true });
});

/* ---- Geografía: provincias, ciudades, terminales ---- */
router.get('/admin/geo', sa, (req, res) => res.json({
  provinces: db.prepare('SELECT * FROM provinces ORDER BY name').all(),
  cities: db.prepare('SELECT c.*, p.name AS province FROM cities c JOIN provinces p ON p.id=c.province_id ORDER BY c.name').all(),
  terminals: db.prepare('SELECT t.*, c.name AS city FROM terminals t JOIN cities c ON c.id=t.city_id ORDER BY c.name, t.name').all(),
}));
const fk = (fn) => (req, res, next) => { try { fn(req, res); } catch (e) { next(String(e.code).startsWith('SQLITE_CONSTRAINT_FOREIGNKEY') ? httpError(409, 'No se puede eliminar: está en uso') : e); } };
router.post('/admin/cities', sa, (req, res) => { const b = req.body; need(b.name, 'Nombre requerido'); need(b.province_id, 'Provincia requerida'); res.status(201).json({ id: db.prepare('INSERT INTO cities(province_id,name) VALUES(?,?)').run(+b.province_id, b.name.trim()).lastInsertRowid }); });
router.delete('/admin/cities/:id', sa, fk((req, res) => { db.prepare('DELETE FROM cities WHERE id=?').run(+req.params.id); res.json({ ok: true }); }));
router.post('/admin/terminals', sa, (req, res) => { const b = req.body; need(b.name, 'Nombre requerido'); need(b.city_id, 'Ciudad requerida'); res.status(201).json({ id: db.prepare('INSERT INTO terminals(city_id,name,address,lat,lng) VALUES(?,?,?,?,?)').run(+b.city_id, b.name.trim(), b.address || null, b.lat ?? null, b.lng ?? null).lastInsertRowid }); });
router.put('/admin/terminals/:id', sa, (req, res) => { const t = db.prepare('SELECT * FROM terminals WHERE id=?').get(+req.params.id); if (!t) throw httpError(404, 'No encontrada'); const b = { ...t, ...req.body }; db.prepare('UPDATE terminals SET city_id=?,name=?,address=?,lat=?,lng=? WHERE id=?').run(b.city_id, b.name, b.address, b.lat, b.lng, t.id); res.json({ ok: true }); });
router.delete('/admin/terminals/:id', sa, fk((req, res) => { db.prepare('DELETE FROM terminals WHERE id=?').run(+req.params.id); res.json({ ok: true }); }));

/* ---- Usuarios globales ---- */
router.get('/admin/users', sa, (req, res) => {
  const { q, role, coop_id } = req.query, c = [], p = [];
  if (q) { c.push("(u.email LIKE ? OR u.nombres||' '||u.apellidos LIKE ? OR u.cedula LIKE ?)"); p.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (role) { c.push('u.role=?'); p.push(role); }
  if (coop_id) { c.push('u.coop_id=?'); p.push(+coop_id); }
  res.json(db.prepare(`SELECT u.id,u.email,u.cedula,u.nombres,u.apellidos,u.role,u.coop_id,u.perm_void,u.active,u.last_login,u.locked_until,c.short_name AS coop FROM users u LEFT JOIN cooperatives c ON c.id=u.coop_id ${c.length ? 'WHERE ' + c.join(' AND ') : ''} ORDER BY u.id DESC LIMIT 300`).all(...p));
});
router.post('/admin/users', sa, (req, res) => {
  const b = req.body || {}; need(b.nombres, 'Nombres requeridos'); need(b.apellidos, 'Apellidos requeridos');
  nameReq(b.nombres, 'Nombres:'); nameReq(b.apellidos, 'Apellidos:'); // HU-51
  if (!validEmail(b.email)) throw httpError(400, 'Correo inválido');
  if (!['SUPERADMIN', 'COOP_ADMIN', 'OFFICE'].includes(b.role)) throw httpError(400, 'Desde aquí se crean Administradores, usuarios de cooperativa u oficinistas');
  if (b.role === 'COOP_ADMIN') need(b.coop_id, 'Selecciona la cooperativa');
  if (b.cedula && !validCedula(b.cedula)) throw httpError(400, 'Cédula inválida');
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(b.email)) throw httpError(409, 'Ya existe un usuario con ese correo');
  if (b.cedula && db.prepare('SELECT 1 FROM users WHERE cedula=?').get(String(b.cedula).trim())) throw httpError(409, 'Ya existe un usuario con esa cédula'); // HU-51
  const pass = randCode(8);
  const id = db.prepare('INSERT INTO users(email,cedula,nombres,apellidos,password_hash,role,coop_id,perm_void,must_change) VALUES(?,?,?,?,?,?,?,?,1)').run(b.email.toLowerCase(), b.cedula || null, b.nombres, b.apellidos, bcrypt.hashSync(pass, 10), b.role, b.role === 'COOP_ADMIN' ? +b.coop_id : null, b.role === 'OFFICE' && b.perm_void ? 1 : 0).lastInsertRowid;
  audit(req, 'create', 'users', id, null, { email: b.email, role: b.role }); res.status(201).json({ id, temp_password: pass });
});
router.put('/admin/users/:id', sa, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(+req.params.id); if (!u) throw httpError(404, 'No encontrado');
  if (u.id === req.user.id && req.body.active === 0) throw httpError(400, 'No puedes desactivarte');
  const b = { ...u, ...req.body };
  db.prepare('UPDATE users SET active=?, perm_void=?, failed_attempts=0, locked_until=NULL WHERE id=?').run(b.active ? 1 : 0, u.role === 'OFFICE' && b.perm_void ? 1 : 0, u.id);
  audit(req, 'update', 'users', u.id, { active: u.active }, { active: b.active }); res.json({ ok: true });
});
router.post('/admin/users/:id/reset-password', sa, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(+req.params.id); if (!u) throw httpError(404, 'No encontrado');
  const pass = randCode(8); db.prepare('UPDATE users SET password_hash=?, must_change=1, failed_attempts=0, locked_until=NULL WHERE id=?').run(bcrypt.hashSync(pass, 10), u.id);
  audit(req, 'reset_password', 'users', u.id); res.json({ temp_password: pass });
});


/* ---- Auditoría, correos y estadísticas ---- */
router.get('/admin/audit', sa, (req, res) => {
  const { q, action, user } = req.query, c = [], p = [];
  if (q) { c.push('(entity LIKE ? OR entity_id LIKE ? OR after LIKE ?)'); p.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (action) { c.push('action=?'); p.push(action); }
  if (user) { c.push('user_email LIKE ?'); p.push(`%${user}%`); }
  res.json(db.prepare(`SELECT * FROM audit_logs ${c.length ? 'WHERE ' + c.join(' AND ') : ''} ORDER BY id DESC LIMIT 500`).all(...p));
});
router.get('/admin/email-log', sa, (req, res) => res.json(db.prepare('SELECT * FROM email_log ORDER BY id DESC LIMIT 200').all()));
router.get('/admin/stats', sa, (req, res) => {
  const d = today(), g = (sql, ...p) => db.prepare(sql).get(...p);
  res.json({
    coops: g('SELECT COUNT(*) c FROM cooperatives WHERE active=1').c, users: g('SELECT COUNT(*) c FROM users').c, clients: g("SELECT COUNT(*) c FROM users WHERE role='CLIENT'").c,
    buses: g("SELECT COUNT(*) c FROM buses WHERE status='ACTIVO'").c, trips_today: g('SELECT COUNT(*) c FROM trips WHERE date=?', d).c,
    sales_today: g("SELECT COALESCE(SUM(total_cents),0) s, COUNT(*) n FROM tickets WHERE status IN ('VALIDO','ABORDADO','BAJO') AND substr(created_at,1,10)=?", d),
    last7: db.prepare("SELECT substr(created_at,1,10) day, COUNT(*) tickets, SUM(total_cents) revenue FROM tickets WHERE status IN ('VALIDO','ABORDADO','BAJO') AND substr(created_at,1,10)>=? GROUP BY 1 ORDER BY 1").all(addDays(d, -6)),
    by_coop: db.prepare("SELECT c.short_name name, COUNT(t.id) tickets, COALESCE(SUM(t.total_cents),0) revenue FROM cooperatives c LEFT JOIN orders o ON o.coop_id=c.id LEFT JOIN tickets t ON t.order_id=o.id AND t.status IN ('VALIDO','ABORDADO','BAJO') GROUP BY c.id ORDER BY revenue DESC").all(),
  });
});
module.exports = router;
