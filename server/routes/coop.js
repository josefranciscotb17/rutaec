/** Gestión de la cooperativa: catálogo operativo, flota, frecuencias, hojas de ruta, viajes y reportes. */
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { db, tx } = require('../db');
const S = require('../lib/settings');
const core = require('../lib/core');
const docs = require('../lib/docs');
const { requireRole, coopId } = require('../lib/auth');
const { notify, audit } = require('../lib/notify');
const { generateRotation, findConflicts } = require('../lib/rotation');
const { refreshFeatured, purchases } = require('../lib/featured');
const { imageUpload, imagesUpload, saveImage } = require('../lib/upload');
const { nowLocal, today, addDays, httpError, constraintKind, validCedula, validEmail, validPlate, validRuc, randCode, money, dow, phoneOpt, nameReq, opt, validUrl, validName, validAccount, onlyDigits, MSG } = require('../lib/util');

const read = requireRole('COOP_ADMIN');
const write = requireRole('COOP_ADMIN');
const asJson = (v) => (typeof v === 'string' ? v : JSON.stringify(v ?? []));
const fkGuard = (fn) => (req, res, next) => { try { fn(req, res, next); } catch (e) { if (constraintKind(e) === 'FOREIGNKEY') e = httpError(409, 'No se puede eliminar: tiene registros asociados. Desactívalo en su lugar.'); next(e); } };
/** HU-51: el chofer y el acompañante deben ser personal Bus activo de la misma cooperativa, y distintos entre sí */
function crewCheck(cid, driverId, assistantId) {
  for (const [id, who] of [[driverId, 'El chofer'], [assistantId, 'El acompañante']]) {
    if (!id) continue;
    if (!db.prepare("SELECT 1 FROM users WHERE id=? AND coop_id=? AND role='BUS' AND active=1").get(+id, cid)) throw httpError(400, `${who} debe ser personal Bus activo de tu cooperativa`);
  }
  if (driverId && assistantId && +driverId === +assistantId) throw httpError(400, 'El chofer y el acompañante deben ser personas distintas');
}
function own(table, id, cid) { const r = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(+id); if (!r || r.coop_id !== cid) throw httpError(404, 'Registro no encontrado'); return r; }

/** CRUD genérico con alcance por cooperativa */
function crud(path, table, cols, { order = 'id', extra, validate } = {}) {
  router.get(path, read, (req, res) => {
    const rows = db.prepare(`SELECT * FROM ${table} WHERE coop_id=? ORDER BY ${order}`).all(coopId(req));
    res.json(extra ? rows.map(extra) : rows);
  });
  router.post(path, write, fkGuard((req, res) => {
    const cid = coopId(req), b = req.body || {};
    if (validate) validate(b, null, cid);
    const vals = cols.map(c => (c === 'amenities' ? asJson(b[c]) : b[c] ?? null));
    const id = db.prepare(`INSERT INTO ${table}(coop_id,${cols.join(',')}) VALUES(?,${cols.map(() => '?').join(',')})`).run(cid, ...vals).lastInsertRowid;
    audit(req, 'create', table, id, null, b);
    res.status(201).json(db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id));
  }));
  router.put(path + '/:id', write, fkGuard((req, res) => {
    const cid = coopId(req), before = own(table, req.params.id, cid), b = { ...before, ...req.body };
    if (validate) validate(b, before, cid);
    db.prepare(`UPDATE ${table} SET ${cols.map(c => c + '=?').join(',')} WHERE id=?`).run(...cols.map(c => (c === 'amenities' ? asJson(b[c]) : b[c] ?? null)), before.id);
    audit(req, 'update', table, before.id, before, req.body);
    res.json(db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(before.id));
  }));
  router.delete(path + '/:id', write, fkGuard((req, res) => {
    const before = own(table, req.params.id, coopId(req));
    db.prepare(`DELETE FROM ${table} WHERE id=?`).run(before.id);
    audit(req, 'delete', table, before.id, before);
    res.json({ ok: true });
  }));
}
const need = (v, msg) => { if (v === undefined || v === null || String(v).trim() === '') throw httpError(400, msg); };

/* ---------- Perfil de la cooperativa ---------- */
router.get('/coop/profile', read, (req, res) => res.json(db.prepare('SELECT id,ruc,name,short_name,color,secondary_color,phone,email,address,logo,whatsapp,facebook,instagram,tiktok,support_email,support_phone,active FROM cooperatives WHERE id=?').get(coopId(req))));
const HEX = /^#[0-9a-fA-F]{6}$/, SOCIAL = ['whatsapp', 'facebook', 'instagram', 'tiktok', 'support_email', 'support_phone'];
router.put('/coop/profile', write, (req, res) => {
  const cid = coopId(req), b = req.body || {}, before = db.prepare('SELECT * FROM cooperatives WHERE id=?').get(cid);
  if (b.email && !validEmail(b.email)) throw httpError(400, 'Correo inválido');
  // La razón social y el RUC identifican legalmente a la cooperativa: solo los cambia el Administrador (HU-49)
  if ((b.name != null && String(b.name).trim() !== before.name) || (b.ruc != null && String(b.ruc).trim() !== (before.ruc || ''))) throw httpError(400, 'La razón social y el RUC solo los cambia el Administrador de la plataforma', 'COOP_LOCKED');
  if (b.color && !HEX.test(b.color)) throw httpError(400, 'Color principal inválido (usa el formato #RRGGBB)');
  if (b.secondary_color && !HEX.test(b.secondary_color)) throw httpError(400, 'Color secundario inválido (usa el formato #RRGGBB)');
  if (b.support_email && !validEmail(b.support_email)) throw httpError(400, 'Correo de soporte inválido');
  // HU-51: teléfonos de 10 dígitos (celular 09…) y redes como enlaces
  if (b.phone !== undefined) b.phone = phoneOpt(b.phone, 'El teléfono');
  if (b.whatsapp !== undefined) b.whatsapp = phoneOpt(b.whatsapp, 'El WhatsApp');
  if (b.support_phone !== undefined) b.support_phone = phoneOpt(b.support_phone, 'El teléfono de soporte');
  for (const k of ['facebook', 'instagram', 'tiktok']) if (b[k] !== undefined) b[k] = opt(b[k], validUrl, `${k[0].toUpperCase() + k.slice(1)}: ${MSG.url}`);
  for (const k of SOCIAL) if (b[k] !== undefined) b[k] = String(b[k] || '').trim() || null;
  db.prepare('UPDATE cooperatives SET ruc=?, name=?, short_name=?, color=?, secondary_color=?, phone=?, email=?, address=?, whatsapp=?, facebook=?, instagram=?, tiktok=?, support_email=?, support_phone=? WHERE id=?')
    .run(before.ruc, before.name, b.short_name ?? before.short_name, b.color || before.color, b.secondary_color === undefined ? before.secondary_color : (b.secondary_color || null), b.phone ?? before.phone, b.email ?? before.email, b.address ?? before.address,
      ...SOCIAL.map((k) => (b[k] === undefined ? before[k] : b[k])), cid);
  audit(req, 'update', 'cooperatives', cid, before, b);
  res.json({ ok: true });
});
router.post('/coop/logo', write, imageUpload, (req, res) => {
  const url = saveImage(req.file); db.prepare('UPDATE cooperatives SET logo=? WHERE id=?').run(url, coopId(req)); res.json({ logo: url });
});

/* ---------- Cuentas bancarias, oficinas, tipos de asiento y grupos ---------- */
crud('/coop/bank-accounts', 'bank_accounts', ['bank', 'type', 'number', 'holder', 'holder_id', 'active'], { order: 'bank', validate: (b) => { need(b.bank, 'Indica el banco'); need(b.number, 'Indica el número de cuenta');
  if (!validAccount(b.number)) throw httpError(400, 'El número de cuenta solo tiene dígitos (de 6 a 20)'); b.number = onlyDigits(b.number); // HU-51
  if (b.holder && !validName(b.holder) && !/^[\wÁÉÍÓÚÜÑáéíóúüñ .&'-]{2,80}$/.test(b.holder)) throw httpError(400, 'El nombre del titular no es válido');
  if (b.holder_id && !validCedula(b.holder_id) && !validRuc(b.holder_id)) throw httpError(400, 'El RUC o la cédula del titular no es válido'); need(b.holder, 'Indica el titular'); b.active = b.active ?? 1; b.type = b.type || 'Ahorros'; } });
crud('/coop/offices', 'offices', ['terminal_id', 'name', 'printer_width', 'auto_print'], { order: 'name', validate: (b) => { need(b.name, 'Indica el nombre'); b.printer_width = [58, 80].includes(+b.printer_width) ? +b.printer_width : 80; b.auto_print = b.auto_print ? 1 : 0; } });
crud('/coop/seat-types', 'seat_types', ['name', 'factor_pct', 'description'], { order: 'factor_pct', validate: (b) => { need(b.name, 'Indica el nombre'); b.factor_pct = Math.max(10, Math.min(500, +b.factor_pct || 100)); } });
crud('/coop/bus-groups', 'bus_groups', ['name', 'description'], { order: 'name', validate: (b) => need(b.name, 'Indica el nombre del grupo'), extra: (g) => ({ ...g, buses: db.prepare("SELECT COUNT(*) c FROM buses WHERE group_id=? AND status='ACTIVO'").get(g.id).c, bus_ids: db.prepare('SELECT id FROM buses WHERE group_id=? ORDER BY number+0, number').all(g.id).map((x) => x.id) }) });
/* Buses del grupo (HU-51): se eligen al crear o editar el grupo. Un bus no puede quedar sin grupo:
   para sacarlo de este, se asigna a otro grupo. */
router.put('/coop/bus-groups/:id/buses', write, (req, res) => {
  const cid = coopId(req), g = own('bus_groups', req.params.id, cid);
  const ids = [...new Set((Array.isArray(req.body && req.body.bus_ids) ? req.body.bus_ids : []).map(Number))];
  for (const id of ids) own('buses', id, cid);
  const out = db.prepare('SELECT id, number FROM buses WHERE group_id=? AND coop_id=?').all(g.id, cid).filter((b) => !ids.includes(b.id));
  if (out.length) throw httpError(400, `Para sacar ${out.length === 1 ? 'el bus ' + out[0].number : 'los buses ' + out.map((b) => b.number).join(', ')} de este grupo, asígnalo a otro grupo`);
  tx(() => { for (const id of ids) db.prepare('UPDATE buses SET group_id=? WHERE id=?').run(g.id, id); })();
  audit(req, 'update', 'bus_groups', g.id, null, { bus_ids: ids });
  res.json({ ok: true, buses: ids.length });
});

/* ---------- Personal ---------- */
const STAFF_ROLES = ['COOP_ADMIN', 'BUS']; // los oficinistas son de la ventanilla global y los crea el Administrador (HU-48)
router.get('/coop/users', read, (req, res) => {
  res.json(db.prepare(`SELECT u.id,u.email,u.cedula,u.nombres,u.apellidos,u.phone,u.role,u.crew_position,u.office_id,u.license,u.license_expires,u.active,u.perm_void,u.last_login,o.name AS office FROM users u LEFT JOIN offices o ON o.id=u.office_id WHERE u.coop_id=? AND u.role IN ('COOP_ADMIN','BUS') ORDER BY u.role,u.apellidos`).all(coopId(req)));
});
function checkStaff(b, id) {
  need(b.nombres, 'Nombres requeridos'); need(b.apellidos, 'Apellidos requeridos');
  nameReq(b.nombres, 'Nombres:'); nameReq(b.apellidos, 'Apellidos:'); b.phone = phoneOpt(b.phone); // HU-51
  if (!validEmail(b.email)) throw httpError(400, 'Correo inválido');
  if (!STAFF_ROLES.includes(b.role)) throw httpError(400, 'Rol inválido');
  if (b.license && !validCedula(onlyDigits(b.license))) throw httpError(400, 'La licencia debe ser el número de cédula del conductor (10 dígitos válidos)'); // HU-51
  if (b.cedula && !validCedula(b.cedula)) throw httpError(400, 'Cédula inválida');
  // HU-51: un solo rol Bus, sin chofer ni ayudante. La columna crew_position se conserva solo porque el CHECK de la
  // migración 002 la exige para BUS; la aplicación ya no la pide ni la usa.
  b.crew_position = b.role === 'BUS' ? 'CHOFER' : null;
  if (b.role === 'BUS' && b.license_expires && b.license_expires < today()) throw httpError(400, 'La licencia está vencida');
  const dup = db.prepare('SELECT id FROM users WHERE email=? AND id<>?').get(b.email, id || 0);
  if (dup) throw httpError(409, 'Ya existe un usuario con ese correo');
  if (b.cedula && db.prepare('SELECT 1 FROM users WHERE cedula=? AND id<>?').get(String(b.cedula).trim(), id || 0)) throw httpError(409, 'Ya existe un usuario con esa cédula'); // HU-51
}
router.post('/coop/users', write, (req, res) => {
  const cid = coopId(req), b = req.body || {}; checkStaff(b);
  const pass = b.password || randCode(8);
  const id = db.prepare('INSERT INTO users(email,cedula,nombres,apellidos,phone,password_hash,role,crew_position,coop_id,office_id,license,license_expires,must_change,perm_void) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?)')
    .run(b.email.trim().toLowerCase(), b.cedula || null, b.nombres.trim(), b.apellidos.trim(), b.phone || null, bcrypt.hashSync(pass, 10), b.role, b.crew_position, cid, b.office_id || null, b.license || null, b.license_expires || null, b.perm_void ? 1 : 0).lastInsertRowid;
  audit(req, 'create', 'users', id, null, { email: b.email, role: b.role });
  res.status(201).json({ id, temp_password: pass });
});
router.put('/coop/users/:id', write, (req, res) => {
  const cid = coopId(req), u = own('users', req.params.id, cid), b = { ...u, ...req.body }; checkStaff(b, u.id);
  if (u.id === req.user.id && (b.active === 0 || b.role !== u.role)) throw httpError(400, 'No puedes desactivarte ni cambiar tu propio rol');
  db.prepare('UPDATE users SET email=?,cedula=?,nombres=?,apellidos=?,phone=?,role=?,crew_position=?,office_id=?,license=?,license_expires=?,active=?,perm_void=? WHERE id=?')
    .run(b.email.trim().toLowerCase(), b.cedula || null, b.nombres, b.apellidos, b.phone || null, b.role, b.crew_position, b.office_id || null, b.license || null, b.license_expires || null, b.active ? 1 : 0, b.perm_void ? 1 : 0, u.id);
  audit(req, 'update', 'users', u.id, { role: u.role, active: u.active }, { role: b.role, active: b.active });
  res.json({ ok: true });
});
router.post('/coop/users/:id/reset-password', write, (req, res) => {
  const u = own('users', req.params.id, coopId(req)), pass = randCode(8);
  db.prepare('UPDATE users SET password_hash=?, must_change=1, failed_attempts=0, locked_until=NULL WHERE id=?').run(bcrypt.hashSync(pass, 10), u.id);
  audit(req, 'reset_password', 'users', u.id);
  res.json({ temp_password: pass });
});

/* ---------- Plantillas de asientos ---------- */
/**
 * Genera la distribución de asientos de pasajeros (HU-37).
 * - Los puestos 1 y 2 son del chofer y el copiloto: no se generan y la numeración empieza en first_label (3).
 * - total_seats (por piso) define las filas; si no llega, se usa rows (compatibilidad con plantillas viejas).
 * - has_bathroom quita los 2 últimos asientos del primer piso (fila trasera, lado derecho) para el baño.
 */
function genLayout({ floors = 1, rows, total_seats, cols = 4, aisle = 2, vip_rows = 0, has_bathroom = false, first_label = 3, vip_name = 'VIP', normal_name = 'Normal', upper_name = 'Piso superior' }) {
  floors = +floors || 1; cols = +cols || 4; aisle = +aisle || 2; first_label = +first_label || 3;
  if (total_seats != null) {
    total_seats = +total_seats;
    if (!(total_seats >= 10 && total_seats <= 70)) throw httpError(400, 'El total de asientos por piso debe estar entre 10 y 70');
    rows = Math.ceil(total_seats / cols);
  }
  rows = +rows || 10;
  const out = [];
  for (let f = 1; f <= floors; f++) {
    const perFloor = total_seats != null ? total_seats : rows * cols;
    let k = 0;
    for (let r = 1; r <= rows; r++) for (let c = 1; c <= cols && k < perFloor; c++, k++) {
      out.push({ f, r, c: c + (c > aisle ? 1 : 0), type: f === 1 ? (r <= vip_rows ? vip_name : normal_name) : upper_name });
    }
  }
  if (has_bathroom === true || has_bathroom === 1 || has_bathroom === '1') {
    const last = out.filter((s) => s.f === 1).sort((a, b) => b.r - a.r || b.c - a.c).slice(0, 2);
    for (const s of last) out.splice(out.indexOf(s), 1);
  }
  out.forEach((s, i) => { s.label = String(first_label + i); });
  return out;
}
router.post('/coop/seat-templates/generate', write, (req, res) => res.json({ layout: genLayout(req.body || {}) }));
crud('/coop/seat-templates', 'seat_templates', ['name', 'floors', 'rows', 'cols', 'layout', 'has_bathroom', 'locked'], {
  order: 'name',
  extra: (t) => ({ ...t, layout: JSON.parse(t.layout), seats: JSON.parse(t.layout).length }),
  validate: (b, before) => {
    need(b.name, 'Indica el nombre');
    b.has_bathroom = b.has_bathroom ? 1 : 0; b.locked = b.locked ? 1 : 0;
    if (before && before.locked && db.prepare("SELECT 1 FROM tickets t JOIN bus_seats s ON s.id=t.seat_id JOIN buses bu ON bu.id=s.bus_id WHERE bu.template_id=? AND t.status IN ('VALIDO','ABORDADO') LIMIT 1").get(before.id)) throw httpError(409, 'La plantilla está bloqueada porque ya hay boletos vendidos');
    const l = typeof b.layout === 'string' ? JSON.parse(b.layout) : b.layout;
    if (!Array.isArray(l) || !l.length) throw httpError(400, 'El diseño está vacío');
    const labels = new Set(); for (const s of l) { if (labels.has(s.label)) throw httpError(400, `Etiqueta de asiento repetida: ${s.label}`); labels.add(s.label); }
    b.layout = JSON.stringify(l); b.floors = Math.max(...l.map(s => s.f)); b.rows = Math.max(...l.map(s => s.r)); b.cols = Math.max(...l.map(s => s.c));
  },
});
function seatTypeId(cid, name) {
  let r = db.prepare('SELECT id FROM seat_types WHERE coop_id=? AND name=?').get(cid, name || 'Normal');
  if (!r) r = { id: db.prepare('INSERT INTO seat_types(coop_id,name,factor_pct) VALUES(?,?,100)').run(cid, name || 'Normal').lastInsertRowid };
  return r.id;
}
const KINDS = ['NORMAL', 'VIP', 'DISCAPACIDAD', 'TRIPULACION', 'BLOQUEADO'];
/** Tipo de asiento (HU-37): explícito en kind o deducido del tipo de tarifa; TRIPULACION y BLOQUEADO no se venden. */
const seatKind = (s) => (KINDS.includes(s.kind) ? s.kind : s.sellable === 0 || s.sellable === false ? 'BLOQUEADO' : s.type === 'VIP' || s.type_name === 'VIP' ? 'VIP' : 'NORMAL');
/** Sincroniza los asientos del bus con un diseño [{f,r,c,label,type|seat_type_id,kind}] */
const syncSeats = tx((bus, layout) => {
  const existing = new Map(db.prepare('SELECT * FROM bus_seats WHERE bus_id=?').all(bus.id).map(s => [s.label, s]));
  const keep = new Set();
  // Regla para no dañar datos: con boletos vigentes no se agregan ni quitan asientos (no se renumera un boleto impreso)
  const sold = db.prepare("SELECT 1 FROM tickets t JOIN bus_seats s ON s.id=t.seat_id WHERE s.bus_id=? AND t.status IN ('RESERVADO','VALIDO','ABORDADO') LIMIT 1").get(bus.id);
  const newLabels = new Set(layout.map(s => String(s.label)));
  if (sold && (newLabels.size !== existing.size || [...newLabels].some(l => !existing.has(l)))) throw httpError(409, 'El bus tiene boletos vendidos; puedes cambiar el tipo de los asientos, pero no agregar ni quitar asientos. Crea un bus o plantilla nueva.');
  for (const s of layout) {
    const kind = seatKind(s), tid = kind === 'VIP' ? seatTypeId(bus.coop_id, 'VIP') : (s.seat_type_id && s.type_name !== 'VIP' ? s.seat_type_id : seatTypeId(bus.coop_id, s.type && s.type !== 'VIP' ? s.type : 'Normal')), sell = ['TRIPULACION', 'BLOQUEADO'].includes(kind) ? 0 : 1;
    keep.add(String(s.label));
    const ex = existing.get(String(s.label));
    if (ex) db.prepare('UPDATE bus_seats SET floor=?,row=?,col=?,seat_type_id=?,sellable=?,kind=? WHERE id=?').run(s.f || s.floor || 1, s.r || s.row, s.c || s.col, tid, sell, kind, ex.id);
    else db.prepare('INSERT INTO bus_seats(bus_id,floor,row,col,label,seat_type_id,sellable,kind) VALUES(?,?,?,?,?,?,?,?)').run(bus.id, s.f || s.floor || 1, s.r || s.row, s.c || s.col, String(s.label), tid, sell, kind);
  }
  for (const [label, ex] of existing) if (!keep.has(label)) {
    const used = db.prepare('SELECT 1 FROM tickets WHERE seat_id=? LIMIT 1').get(ex.id);
    if (used) db.prepare('UPDATE bus_seats SET sellable=0 WHERE id=?').run(ex.id); else db.prepare('DELETE FROM bus_seats WHERE id=?').run(ex.id);
  }
  const cap = db.prepare('SELECT COUNT(*) c FROM bus_seats WHERE bus_id=? AND sellable=1').get(bus.id).c;
  const floors = db.prepare('SELECT COALESCE(MAX(floor),1) f FROM bus_seats WHERE bus_id=?').get(bus.id).f;
  db.prepare('UPDATE buses SET capacity=?, floors=? WHERE id=?').run(cap, floors, bus.id);
});

/* ---------- Buses ---------- */
const BUS_COLS = ['group_id', 'number', 'plate', 'color', 'year', 'chassis_brand', 'body_brand', 'model', 'amenities', 'status', 'tech_review_expires', 'registration_expires', 'template_id', 'has_bathroom'];
function busValidate(b, before, cid) {
  need(b.number, 'Indica el número de unidad');
  b.plate = String(b.plate || '').toUpperCase().trim();
  if (!validPlate(b.plate)) throw httpError(400, 'Placa inválida (formato ABC-1234)');
  const maxYear = +today().slice(0, 4) + 1; // HU-51
  if (b.year != null && b.year !== '' && !(Number.isInteger(+b.year) && +b.year >= 1990 && +b.year <= maxYear)) throw httpError(400, `El año del modelo debe estar entre 1990 y ${maxYear}`);
  if (!before) { // alta: datos completos del bus (los buses ya registrados se editan sin exigirlos)
    need(b.chassis_brand, 'Indica la marca del chasis'); need(b.body_brand, 'Indica la marca de la carrocería');
    need(b.year, 'Indica el año del modelo'); need(b.group_id, 'Asigna el bus a un grupo');
  }
  if (b.year && (b.year < 1990 || b.year > new Date().getFullYear() + 1)) throw httpError(400, 'Año inválido');
  b.status = ['ACTIVO', 'MANTENIMIENTO', 'BAJA'].includes(b.status) ? b.status : 'ACTIVO';
  b.has_bathroom = b.has_bathroom === true || b.has_bathroom === 1 || b.has_bathroom === '1' ? 1 : 0;
  if (b.group_id) own('bus_groups', b.group_id, cid);
  if (db.prepare('SELECT 1 FROM buses WHERE plate=? AND id<>?').get(b.plate, before ? before.id : 0)) throw httpError(409, `La placa ${b.plate} ya está registrada`);
  if (db.prepare('SELECT 1 FROM buses WHERE coop_id=? AND number=? AND id<>?').get(cid, String(b.number), before ? before.id : 0)) throw httpError(409, `Ya existe la unidad N.º ${b.number}`);
}
router.get('/coop/buses', read, (req, res) => {
  res.json(db.prepare('SELECT b.*, g.name AS group_name FROM buses b LEFT JOIN bus_groups g ON g.id=b.group_id WHERE b.coop_id=? ORDER BY b.number+0, b.number').all(coopId(req)).map(b => ({ ...b, amenities: JSON.parse(b.amenities || '[]') })));
});
router.post('/coop/buses', write, fkGuard((req, res) => {
  const cid = coopId(req), b = req.body || {}; busValidate(b, null, cid);
  const id = db.prepare(`INSERT INTO buses(coop_id,${BUS_COLS.join(',')}) VALUES(?,${BUS_COLS.map(() => '?').join(',')})`).run(cid, ...BUS_COLS.map(c => c === 'amenities' ? asJson(b[c]) : b[c] ?? null)).lastInsertRowid;
  if (b.template_id) { const t = own('seat_templates', b.template_id, cid); syncSeats({ id, coop_id: cid }, JSON.parse(t.layout)); if (t.has_bathroom) db.prepare('UPDATE buses SET has_bathroom=1 WHERE id=?').run(id); }
  audit(req, 'create', 'buses', id, null, { number: b.number, plate: b.plate });
  res.status(201).json(db.prepare('SELECT * FROM buses WHERE id=?').get(id));
}));
router.put('/coop/buses/:id', write, fkGuard((req, res) => {
  const cid = coopId(req), before = own('buses', req.params.id, cid), b = { ...before, ...req.body, amenities: req.body.amenities ?? JSON.parse(before.amenities) }; busValidate(b, before, cid);
  db.prepare(`UPDATE buses SET ${BUS_COLS.map(c => c + '=?').join(',')} WHERE id=?`).run(...BUS_COLS.map(c => c === 'amenities' ? asJson(b[c]) : b[c] ?? null), before.id);
  if (req.body.template_id && req.body.template_id !== before.template_id) { const t = own('seat_templates', req.body.template_id, cid); syncSeats(before, JSON.parse(t.layout)); }
  audit(req, 'update', 'buses', before.id, before, req.body);
  res.json({ ok: true });
}));
router.delete('/coop/buses/:id', write, fkGuard((req, res) => {
  const b = own('buses', req.params.id, coopId(req));
  if (db.prepare('SELECT 1 FROM trips WHERE bus_id=? LIMIT 1').get(b.id)) { db.prepare("UPDATE buses SET status='BAJA' WHERE id=?").run(b.id); audit(req, 'retire', 'buses', b.id); return res.json({ ok: true, retired: true }); }
  db.prepare('DELETE FROM buses WHERE id=?').run(b.id); audit(req, 'delete', 'buses', b.id); res.json({ ok: true });
}));
router.post('/coop/buses/:id/photo', write, imageUpload, (req, res) => {
  const b = own('buses', req.params.id, coopId(req)), url = saveImage(req.file); db.prepare('UPDATE buses SET photo=? WHERE id=?').run(url, b.id); res.json({ photo: url });
});
/* Galería del bus (HU-38): hasta 6 fotos; la primera queda como portada (buses.photo) */
const MAX_PHOTOS = 6;
router.get('/coop/buses/:id/photos', read, (req, res) => {
  const b = own('buses', req.params.id, coopId(req));
  res.json(db.prepare('SELECT id,url,ord FROM bus_photos WHERE bus_id=? ORDER BY ord,id').all(b.id));
});
router.post('/coop/buses/:id/photos', write, imagesUpload, (req, res) => {
  const b = own('buses', req.params.id, coopId(req)), files = Array.isArray(req.files) ? req.files : [];
  if (!files.length) throw httpError(400, 'Adjunta al menos una foto');
  const n = db.prepare('SELECT COUNT(*) n FROM bus_photos WHERE bus_id=?').get(b.id).n;
  if (n + files.length > MAX_PHOTOS) throw httpError(400, `Máximo ${MAX_PHOTOS} fotos por bus (ya tiene ${n})`);
  const urls = files.map(saveImage);
  tx(() => {
    urls.forEach((url, i) => db.prepare('INSERT INTO bus_photos(bus_id,url,ord) VALUES(?,?,?)').run(b.id, url, n + i));
    if (!b.photo) db.prepare('UPDATE buses SET photo=? WHERE id=?').run(urls[0], b.id);
  })();
  audit(req, 'create', 'bus_photos', b.id, null, { count: urls.length });
  res.status(201).json(db.prepare('SELECT id,url,ord FROM bus_photos WHERE bus_id=? ORDER BY ord,id').all(b.id));
});
router.delete('/coop/buses/:id/photos/:pid', write, (req, res) => {
  const b = own('buses', req.params.id, coopId(req));
  const p = db.prepare('SELECT * FROM bus_photos WHERE id=? AND bus_id=?').get(+req.params.pid, b.id); if (!p) throw httpError(404, 'Foto no encontrada');
  tx(() => {
    db.prepare('DELETE FROM bus_photos WHERE id=?').run(p.id);
    if (b.photo === p.url) { const next = db.prepare('SELECT url FROM bus_photos WHERE bus_id=? ORDER BY ord,id LIMIT 1').get(b.id); db.prepare('UPDATE buses SET photo=? WHERE id=?').run(next ? next.url : null, b.id); }
  })();
  audit(req, 'delete', 'bus_photos', p.id);
  res.json({ ok: true });
});
router.get('/coop/buses/:id/seats', read, (req, res) => {
  const b = own('buses', req.params.id, coopId(req));
  res.json(db.prepare('SELECT s.*, st.name AS type_name FROM bus_seats s JOIN seat_types st ON st.id=s.seat_type_id WHERE s.bus_id=? ORDER BY floor,row,col').all(b.id));
});
router.put('/coop/buses/:id/seats', write, (req, res) => {
  const b = own('buses', req.params.id, coopId(req)), layout = req.body.seats;
  if (!Array.isArray(layout) || !layout.length) throw httpError(400, 'Envía el listado de asientos');
  const labels = new Set(); for (const s of layout) { if (labels.has(String(s.label))) throw httpError(400, `Etiqueta repetida: ${s.label}`); labels.add(String(s.label)); }
  syncSeats(b, layout); audit(req, 'update_seats', 'buses', b.id); res.json({ ok: true });
});

/* ---------- Frecuencias, paradas y tarifas ---------- */
function freqFull(f) {
  f.stops = db.prepare('SELECT s.ord,s.terminal_id,s.minutes,s.km,s.days,tm.name AS terminal,ci.name AS city FROM frequency_stops s JOIN terminals tm ON tm.id=s.terminal_id JOIN cities ci ON ci.id=tm.city_id WHERE s.frequency_id=? ORDER BY s.ord').all(f.id);
  f.fares = db.prepare('SELECT from_ord,to_ord,price_cents FROM fares WHERE frequency_id=? ORDER BY from_ord,to_ord').all(f.id);
  f.origin = f.stops[0] && f.stops[0].city; f.dest = f.stops.length ? f.stops[f.stops.length - 1].city : null;
  return f;
}
router.get('/coop/frequencies', read, (req, res) => res.json(db.prepare('SELECT * FROM frequencies WHERE coop_id=? ORDER BY depart_time, id').all(coopId(req)).map(freqFull)));
/** Tarifa completa -> matriz proporcional a los km (redondeo a 5 centavos, mínimo $0.50) */
function autoFares(stops, fullCents) {
  const totalKm = stops[stops.length - 1].km || stops.length - 1, out = [];
  for (let a = 0; a < stops.length; a++) for (let b = a + 1; b < stops.length; b++) {
    const share = (stops[b].km - stops[a].km) / (totalKm || 1);
    out.push({ from_ord: a, to_ord: b, price_cents: Math.max(50, Math.round(fullCents * share / 5) * 5) });
  }
  return out;
}
const saveFreq = tx((cid, id, b) => {
  const f = [b.origin_terminal_id, b.dest_terminal_id];
  const stops = (b.stops || []).map((s, i, arr) => ({ terminal_id: +s.terminal_id, minutes: +s.minutes || 0, km: +s.km || 0, ord: i, days: i === 0 || i === arr.length - 1 ? '1111111' : String(s.days || '1111111') }));
  if (stops.some(s => !/^[01]{7}$/.test(s.days))) throw httpError(400, 'Días de parada inválidos (7 caracteres 0/1, de lunes a domingo)');
  if (stops.length < 2) throw httpError(400, 'Define al menos origen y destino');
  if (new Set(stops.map(s => s.terminal_id)).size !== stops.length) throw httpError(400, 'Una terminal se repite en la ruta');
  stops[0].minutes = 0; stops[0].km = 0; stops[stops.length - 1].minutes = +b.duration_min;
  for (let i = 1; i < stops.length; i++) if (stops[i].minutes <= stops[i - 1].minutes || stops[i].km < stops[i - 1].km) throw httpError(400, 'Los minutos y km de las paradas deben ser crecientes');
  const group = own('bus_groups', b.group_id, cid); // una frecuencia pertenece a un solo grupo de buses
  const vals = [group.id, stops[0].terminal_id, stops[stops.length - 1].terminal_id, b.depart_time, +b.duration_min, stops.length > 2 ? 'CON_PARADAS' : 'DIRECTA', String(b.resolution_number).trim(), b.resolution_date || null, b.days || '1111111', b.active === 0 || b.active === false ? 0 : 1];
  if (id) db.prepare('UPDATE frequencies SET group_id=?,origin_terminal_id=?,dest_terminal_id=?,depart_time=?,duration_min=?,kind=?,resolution_number=?,resolution_date=?,days=?,active=? WHERE id=?').run(...vals, id);
  else id = db.prepare('INSERT INTO frequencies(group_id,origin_terminal_id,dest_terminal_id,depart_time,duration_min,kind,resolution_number,resolution_date,days,active,coop_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(...vals, cid).lastInsertRowid;
  const hasTickets = db.prepare('SELECT 1 FROM tickets t JOIN trips tr ON tr.id=t.trip_id WHERE tr.frequency_id=? LIMIT 1').get(id);
  const oldStops = db.prepare('SELECT ord, terminal_id, minutes, days FROM frequency_stops WHERE frequency_id=? ORDER BY ord').all(id), oldN = oldStops.length;
  if (hasTickets && oldN !== stops.length) throw httpError(409, 'La frecuencia ya tiene boletos: no se puede cambiar el número de paradas');
  // HU-51: con boletos vigentes en viajes futuros, las paradas (ciudad, minutos y días) no cambian: los boletos vendidos quedarían con otra ruta u otra hora
  const future = db.prepare("SELECT 1 FROM tickets t JOIN trips tr ON tr.id=t.trip_id WHERE tr.frequency_id=? AND tr.date >= ? AND t.status IN ('RESERVADO','VALIDO','ABORDADO') LIMIT 1").get(id, today());
  if (future && oldN === stops.length && oldStops.some((o, i) => o.terminal_id !== +stops[i].terminal_id || o.minutes !== +stops[i].minutes || (o.days || '1111111') !== (stops[i].days || '1111111')))
    throw httpError(409, 'Hay boletos vendidos para viajes futuros de esta frecuencia: no se pueden cambiar las paradas, sus horas ni sus días. Crea una frecuencia nueva o espera a que pasen esos viajes.', 'FREQ_HAS_TICKETS');
  db.prepare('DELETE FROM frequency_stops WHERE frequency_id=?').run(id);
  for (const s of stops) db.prepare('INSERT INTO frequency_stops(frequency_id,ord,terminal_id,minutes,km,days) VALUES(?,?,?,?,?,?)').run(id, s.ord, s.terminal_id, s.minutes, s.km, s.days);
  let fares = b.fares;
  if (!fares && b.auto_fare_cents) fares = autoFares(stops, +b.auto_fare_cents);
  if (fares) {
    db.prepare('DELETE FROM fares WHERE frequency_id=?').run(id);
    for (const r of fares) { if (!(r.price_cents > 0)) throw httpError(400, 'Toda tarifa debe ser mayor a 0'); db.prepare('INSERT INTO fares(frequency_id,from_ord,to_ord,price_cents) VALUES(?,?,?,?)').run(id, r.from_ord, r.to_ord, Math.round(r.price_cents)); }
  } else if (!db.prepare('SELECT 1 FROM fares WHERE frequency_id=?').get(id)) throw httpError(400, 'Define las tarifas (matriz o tarifa completa)');
  return id;
});
function freqCheck(b) {
  need(b.group_id, 'Elige el grupo de buses de la frecuencia');
  need(b.resolution_number, 'Ingresa el número de resolución de la ANT');
  if (String(b.resolution_number).trim().length < 5) throw httpError(400, 'El número de resolución de la ANT debe tener al menos 5 caracteres');
  if (b.kind === 'DIRECTA' && Array.isArray(b.stops) && b.stops.length > 2) throw httpError(400, 'Una frecuencia directa solo tiene origen y destino');
  if (!/^\d{2}:\d{2}$/.test(b.depart_time || '')) throw httpError(400, 'Hora de salida inválida (HH:MM)');
  if (!(+b.duration_min >= 15)) throw httpError(400, 'Duración inválida');
  if (b.days && !/^[01]{7}$/.test(b.days)) throw httpError(400, 'Días inválidos');
}
router.post('/coop/frequencies', write, (req, res) => { const cid = coopId(req); freqCheck(req.body); const id = saveFreq(cid, null, req.body); audit(req, 'create', 'frequencies', id); res.status(201).json(freqFull(db.prepare('SELECT * FROM frequencies WHERE id=?').get(id))); });
router.put('/coop/frequencies/:id', write, (req, res) => { const cid = coopId(req), f = own('frequencies', req.params.id, cid); freqCheck(req.body); saveFreq(cid, f.id, req.body); audit(req, 'update', 'frequencies', f.id, f, req.body); res.json(freqFull(db.prepare('SELECT * FROM frequencies WHERE id=?').get(f.id))); });
router.delete('/coop/frequencies/:id', write, fkGuard((req, res) => {
  const f = own('frequencies', req.params.id, coopId(req));
  if (db.prepare('SELECT 1 FROM trips WHERE frequency_id=? LIMIT 1').get(f.id)) { db.prepare('UPDATE frequencies SET active=0 WHERE id=?').run(f.id); return res.json({ ok: true, deactivated: true }); }
  db.prepare('DELETE FROM frequencies WHERE id=?').run(f.id); audit(req, 'delete', 'frequencies', f.id); res.json({ ok: true });
}));
router.get('/coop/terminals', read, (req, res) => res.json(db.prepare('SELECT t.id,t.name,t.address,c.name AS city,c.id AS city_id,p.name AS province FROM terminals t JOIN cities c ON c.id=t.city_id JOIN provinces p ON p.id=c.province_id ORDER BY c.name').all()));

/* ---------- Rutas destacadas (HU-40, HU-51): dentro del cupo comprado al Administrador ---------- */
const featuredState = (cid) => (refreshFeatured(cid), {
  limit: db.prepare('SELECT featured_limit l FROM cooperatives WHERE id=?').get(cid).l,
  purchases: purchases(cid).filter((p) => p.state !== 'VENCIDA'),
  items: db.prepare('SELECT frequency_id FROM featured_routes WHERE coop_id=? ORDER BY created_at').all(cid).map((r) => r.frequency_id),
});
router.get('/coop/featured-routes', read, (req, res) => { const s = featuredState(coopId(req)); res.json({ ...s, used: s.items.length }); });
router.post('/coop/featured-routes', write, (req, res) => {
  const cid = coopId(req), f = own('frequencies', req.body && req.body.frequency_id, cid);
  tx(() => {
    const s = featuredState(cid);
    if (s.items.includes(f.id)) return;
    if (s.items.length >= s.limit) throw httpError(422, s.limit ? `Alcanzaste el límite de ${s.limit} rutas destacadas que compraste` : 'Tu cooperativa no tiene espacios vigentes para rutas destacadas: cómpralos al Administrador', 'FEATURED_LIMIT');
    db.prepare('INSERT INTO featured_routes(coop_id,frequency_id) VALUES(?,?)').run(cid, f.id); // el disparador repite la regla en la base
  })();
  audit(req, 'create', 'featured_routes', f.id);
  const s = featuredState(cid); res.status(201).json({ ...s, used: s.items.length });
});
router.delete('/coop/featured-routes/:frequency_id', write, (req, res) => {
  const cid = coopId(req);
  db.prepare('DELETE FROM featured_routes WHERE coop_id=? AND frequency_id=?').run(cid, +req.params.frequency_id);
  audit(req, 'delete', 'featured_routes', req.params.frequency_id);
  const s = featuredState(cid); res.json({ ...s, used: s.items.length });
});

/* ---------- Hojas de ruta (rotación) ---------- */
function sheetInputs(cid, b) {
  const group = own('bus_groups', b.group_id, cid);
  const buses = db.prepare("SELECT id,number FROM buses WHERE coop_id=? AND group_id=? AND status='ACTIVO' ORDER BY number+0, number").all(cid, group.id);
  // La hoja de ruta de un grupo solo usa las frecuencias de ese grupo (relación grupo ↔ frecuencias ↔ buses, HU-39)
  let freqs = db.prepare('SELECT * FROM frequencies WHERE coop_id=? AND group_id=? AND active=1 ORDER BY depart_time,id').all(cid, group.id);
  if (Array.isArray(b.frequency_ids) && b.frequency_ids.length) freqs = b.frequency_ids.map(id => freqs.find(f => f.id === +id)).filter(Boolean);
  // HU-51: todo el personal Bus rota; el segundo tripulante sale de la misma lista desplazada a la mitad, así nunca coincide con el primero
  const crew = db.prepare("SELECT id FROM users WHERE coop_id=? AND role='BUS' AND active=1 ORDER BY id").all(cid), half = Math.ceil(crew.length / 2);
  const drivers = crew, assistants = crew.length > 1 ? [...crew.slice(half), ...crew.slice(0, half)] : [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.start_date || '') || !/^\d{4}-\d{2}-\d{2}$/.test(b.end_date || '') || b.end_date < b.start_date) throw httpError(400, 'Rango de fechas inválido');
  if ((new Date(b.end_date) - new Date(b.start_date)) / 864e5 > 92) throw httpError(400, 'El rango máximo es de 93 días');
  return { group, buses, freqs, drivers, assistants };
}
router.post('/coop/route-sheets/preview', write, (req, res) => {
  const cid = coopId(req), b = req.body || {}, { buses, freqs, drivers, assistants } = sheetInputs(cid, b);
  const r = generateRotation({ buses, frequencies: freqs, start: b.start_date, end: b.end_date, drivers, assistants });
  const info = Object.fromEntries(freqs.map(f => [f.id, f]));
  r.conflicts = findConflicts(r.entries, info, +b.rest_min || 60);
  r.frequencies = freqs.map(f => ({ id: f.id, depart_time: f.depart_time, ...freqFull({ ...f }) }));
  r.buses = buses;
  res.json(r);
});
router.post('/coop/route-sheets', write, (req, res) => {
  const cid = coopId(req), b = req.body || {}; sheetInputs(cid, b);
  if (!Array.isArray(b.entries) || !b.entries.length) throw httpError(400, 'La hoja no tiene asignaciones');
  const id = tx(() => {
    const sid = db.prepare("INSERT INTO route_sheets(coop_id,group_id,start_date,end_date,mode,status,created_by,created_at) VALUES(?,?,?,?,?,'BORRADOR',?,?)").run(cid, b.group_id, b.start_date, b.end_date, b.mode || 'AUTO', req.user.id, nowLocal()).lastInsertRowid;
    for (const e of b.entries) {
      own('buses', e.bus_id, cid); crewCheck(cid, e.driver_id, e.assistant_id);
      db.prepare('INSERT INTO route_sheet_entries(sheet_id,date,slot,frequency_id,bus_id,driver_id,assistant_id) VALUES(?,?,?,?,?,?,?)').run(sid, e.date, e.slot, e.frequency_id || null, e.bus_id, e.driver_id || null, e.assistant_id || null);
    }
    return sid;
  })();
  audit(req, 'create', 'route_sheets', id);
  res.status(201).json({ id });
});
router.get('/coop/route-sheets', read, (req, res) => res.json(db.prepare(`SELECT r.*, g.name AS group_name, (SELECT COUNT(*) FROM route_sheet_entries e WHERE e.sheet_id=r.id) AS entries FROM route_sheets r JOIN bus_groups g ON g.id=r.group_id WHERE r.coop_id=? ORDER BY r.start_date DESC`).all(coopId(req))));
function sheetDetail(s) {
  s.entries = db.prepare(`SELECT e.*, b.number AS bus_number, f.depart_time, ot.name AS origin, dt.name AS dest, u.nombres||' '||u.apellidos AS driver, a.nombres||' '||a.apellidos AS assistant
    FROM route_sheet_entries e JOIN buses b ON b.id=e.bus_id LEFT JOIN frequencies f ON f.id=e.frequency_id LEFT JOIN terminals ot ON ot.id=f.origin_terminal_id LEFT JOIN terminals dt ON dt.id=f.dest_terminal_id
    LEFT JOIN users u ON u.id=e.driver_id LEFT JOIN users a ON a.id=e.assistant_id WHERE e.sheet_id=? ORDER BY e.date, e.slot`).all(s.id);
  return s;
}
router.get('/coop/route-sheets/:id', read, (req, res) => res.json(sheetDetail(own('route_sheets', req.params.id, coopId(req)))));
router.put('/coop/route-sheets/:id/entries/:eid', write, (req, res) => {
  const cid = coopId(req), s = own('route_sheets', req.params.id, cid), e = db.prepare('SELECT * FROM route_sheet_entries WHERE id=? AND sheet_id=?').get(+req.params.eid, s.id);
  if (!e) throw httpError(404, 'Asignación no encontrada');
  const b = { ...e, ...req.body }; own('buses', b.bus_id, cid); crewCheck(cid, b.driver_id, b.assistant_id);
  db.prepare('UPDATE route_sheet_entries SET bus_id=?, driver_id=?, assistant_id=?, frequency_id=? WHERE id=?').run(b.bus_id, b.driver_id || null, b.assistant_id || null, b.frequency_id || null, e.id);
  res.json({ ok: true });
});
router.post('/coop/route-sheets/:id/publish', write, (req, res) => {
  const cid = coopId(req), s = own('route_sheets', req.params.id, cid);
  const entries = db.prepare('SELECT e.*, f.depart_time FROM route_sheet_entries e JOIN frequencies f ON f.id=e.frequency_id WHERE e.sheet_id=? AND e.frequency_id IS NOT NULL').all(s.id);
  const info = Object.fromEntries(db.prepare('SELECT id,depart_time,duration_min FROM frequencies WHERE coop_id=?').all(cid).map(f => [f.id, f]));
  const conflicts = findConflicts(entries, info, 0);
  if (conflicts.length && !req.body.force) throw httpError(409, 'Hay conflictos: ' + conflicts.slice(0, 3).join('; '), 'CONFLICTS');
  let created = 0, updated = 0, skipped = 0;
  tx(() => {
    for (const e of entries) {
      const at = `${e.date} ${e.depart_time}:00`;
      const ex = db.prepare('SELECT * FROM trips WHERE frequency_id=? AND date=? AND depart_at=?').get(e.frequency_id, e.date, at);
      if (ex) {
        const sold = db.prepare("SELECT 1 FROM tickets WHERE trip_id=? AND status IN ('RESERVADO','VALIDO','ABORDADO') LIMIT 1").get(ex.id);
        if (sold && ex.bus_id !== e.bus_id) { skipped++; continue; }
        db.prepare("UPDATE trips SET bus_id=?, driver_id=?, assistant_id=? WHERE id=? AND status='PROGRAMADO'").run(e.bus_id, e.driver_id, e.assistant_id, ex.id); updated++;
      } else { db.prepare('INSERT INTO trips(frequency_id,bus_id,date,depart_at,driver_id,assistant_id) VALUES(?,?,?,?,?,?)').run(e.frequency_id, e.bus_id, e.date, at, e.driver_id, e.assistant_id); created++; }
    }
    db.prepare("UPDATE route_sheets SET status='PUBLICADA' WHERE id=?").run(s.id);
  })();
  audit(req, 'publish', 'route_sheets', s.id, null, { created, updated, skipped });
  res.json({ created, updated, skipped });
});
router.delete('/coop/route-sheets/:id', write, (req, res) => {
  const s = own('route_sheets', req.params.id, coopId(req));
  if (s.status === 'PUBLICADA') throw httpError(409, 'La hoja ya fue publicada; los viajes existen. Cancela los viajes si es necesario.');
  db.prepare('DELETE FROM route_sheets WHERE id=?').run(s.id); res.json({ ok: true });
});
router.get('/coop/route-sheets/:id/print', read, (req, res) => {
  const s = sheetDetail(own('route_sheets', req.params.id, coopId(req))), dates = [...new Set(s.entries.map(e => e.date))];
  const slots = [...new Set(s.entries.map(e => e.slot))].sort((a, b) => a - b), by = {};
  s.entries.forEach(e => by[e.date + '|' + e.slot] = e);
  const head = slots.map(sl => { const e = s.entries.find(x => x.slot === sl && x.frequency_id); return `<th>${e ? docs.esc(e.depart_time + ' ' + e.origin + '→' + e.dest) : 'PARADA'}</th>`; }).join('');
  const rows = dates.map(d => `<tr><td><b>${d}</b></td>${slots.map(sl => { const e = by[d + '|' + sl]; return `<td>${e ? (e.frequency_id ? `Bus ${docs.esc(e.bus_number)}<br><small>${docs.esc(e.driver || '')}</small>` : `<i>Parada (Bus ${docs.esc(e.bus_number)})</i>`) : '-'}</td>`; }).join('')}</tr>`).join('');
  res.type('html').send(docs.a4Page('Hoja de ruta', `<h1>Hoja de ruta ${s.start_date} a ${s.end_date}</h1><table><tr><th>Fecha</th>${head}</tr>${rows}</table><div class="sig"><div>Gerente</div><div>Despachador</div></div>`));
});

/* ---------- Viajes ---------- */
router.get('/coop/trips', read, (req, res) => {
  const cid = coopId(req), date = req.query.date || today();
  core.expireOrders();
  const rows = db.prepare(`SELECT t.id FROM trips t JOIN frequencies f ON f.id=t.frequency_id WHERE f.coop_id=? AND t.date BETWEEN ? AND ? ORDER BY t.depart_at`).all(cid, date, req.query.to || date);
  res.json(rows.map(({ id }) => {
    const t = core.getTrip(id), sold = db.prepare("SELECT COUNT(*) c, COALESCE(SUM(total_cents),0) s FROM tickets WHERE trip_id=? AND status IN ('VALIDO','ABORDADO','BAJO')").get(id);
    const drv = t.driver_id ? db.prepare('SELECT nombres,apellidos FROM users WHERE id=?').get(t.driver_id) : null;
    return { id, date: t.date, depart_at: t.depart_at, status: t.status, platform: t.platform, bus_id: t.bus_id, bus_number: t.bus_number, plate: t.plate, driver_id: t.driver_id, assistant_id: t.assistant_id, driver: drv ? drv.nombres + ' ' + drv.apellidos : null, origin: t.stops[0].city, dest: t.stops[t.stops.length - 1].city, capacity: t.capacity, sold: sold.c, revenue_cents: sold.s };
  }));
});
router.post('/coop/trips', write, (req, res) => {
  const cid = coopId(req), b = req.body || {}, f = own('frequencies', b.frequency_id, cid); own('buses', b.bus_id, cid);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || '')) throw httpError(400, 'Fecha inválida');
  crewCheck(cid, b.driver_id, b.assistant_id);
  const id = db.prepare('INSERT INTO trips(frequency_id,bus_id,date,depart_at,driver_id,assistant_id,platform) VALUES(?,?,?,?,?,?,?)').run(f.id, b.bus_id, b.date, `${b.date} ${f.depart_time}:00`, b.driver_id || null, b.assistant_id || null, b.platform || null).lastInsertRowid;
  audit(req, 'create', 'trips', id); res.status(201).json({ id });
});
router.put('/coop/trips/:id', write, (req, res) => {
  const cid = coopId(req), t = db.prepare('SELECT t.*, f.coop_id FROM trips t JOIN frequencies f ON f.id=t.frequency_id WHERE t.id=?').get(+req.params.id);
  if (!t || t.coop_id !== cid) throw httpError(404, 'Viaje no encontrado');
  const b = { ...t, ...req.body };
  if (b.bus_id !== t.bus_id) {
    own('buses', b.bus_id, cid);
    if (db.prepare("SELECT 1 FROM tickets WHERE trip_id=? AND status IN ('RESERVADO','VALIDO','ABORDADO') LIMIT 1").get(t.id)) throw httpError(409, 'Ya hay boletos vendidos: no se puede cambiar el bus');
  }
  crewCheck(cid, b.driver_id, b.assistant_id);
  db.prepare('UPDATE trips SET bus_id=?, driver_id=?, assistant_id=?, platform=? WHERE id=?').run(b.bus_id, b.driver_id || null, b.assistant_id || null, b.platform || null, t.id);
  audit(req, 'update', 'trips', t.id, t, req.body); res.json({ ok: true });
});
router.post('/coop/trips/:id/cancel', write, (req, res) => {
  const cid = coopId(req), t = db.prepare('SELECT t.*, f.coop_id FROM trips t JOIN frequencies f ON f.id=t.frequency_id WHERE t.id=?').get(+req.params.id);
  if (!t || t.coop_id !== cid) throw httpError(404, 'Viaje no encontrado');
  if (['EN_RUTA', 'FINALIZADO', 'CANCELADO'].includes(t.status)) throw httpError(409, 'El viaje no puede cancelarse en su estado actual');
  const reason = String(req.body.reason || '').trim(); need(reason, 'Indica el motivo');
  const orders = db.prepare("SELECT DISTINCT o.* FROM orders o WHERE o.trip_id=? AND o.status IN ('RESERVADO','EN_REVISION','PAGADO')").all(t.id);
  tx(() => {
    db.prepare("UPDATE trips SET status='CANCELADO', cancel_reason=? WHERE id=?").run(reason, t.id);
    for (const o of orders) {
      db.prepare("UPDATE tickets SET status='ANULADO', void_reason=?, voided_by=? WHERE order_id=? AND status IN ('RESERVADO','VALIDO')").run('Viaje cancelado: ' + reason, req.user.id, o.id);
      db.prepare("UPDATE orders SET status='CANCELADO', note=? WHERE id=?").run('Viaje cancelado: ' + reason, o.id);
      if (o.buyer_id) notify(o.buyer_id, 'Viaje cancelado', `El viaje de tu orden ${o.code} fue cancelado (${reason}). ${o.status === 'PAGADO' ? 'Contacta a la cooperativa para la devolución de tu dinero.' : ''}`, '#/orders');
    }
  })();
  audit(req, 'cancel', 'trips', t.id, null, { reason, orders: orders.length });
  res.json({ ok: true, orders: orders.length, refunds_pending: orders.filter(o => o.status === 'PAGADO').length });
});

/* ---------- Reportes ---------- */
function range(req) { const to = req.query.to || today(), from = req.query.from || addDays(to, -29); return { from, to }; }
router.get('/coop/dashboard', read, (req, res) => {
  const cid = coopId(req), d = today(), m = d.slice(0, 7) + '-01';
  const q = (sql, ...p) => db.prepare(sql).get(cid, ...p);
  res.json({
    today: q("SELECT COUNT(*) tickets, COALESCE(SUM(t.total_cents),0) revenue FROM tickets t JOIN orders o ON o.id=t.order_id WHERE o.coop_id=? AND t.status IN ('VALIDO','ABORDADO','BAJO') AND substr(o.paid_at,1,10)=?", d),
    month: q("SELECT COUNT(*) tickets, COALESCE(SUM(t.total_cents),0) revenue FROM tickets t JOIN orders o ON o.id=t.order_id WHERE o.coop_id=? AND t.status IN ('VALIDO','ABORDADO','BAJO') AND substr(o.paid_at,1,10)>=?", m),
    trips_today: q("SELECT COUNT(*) c FROM trips t JOIN frequencies f ON f.id=t.frequency_id WHERE f.coop_id=? AND t.date=?", d).c,
    pending_payments: q("SELECT COUNT(*) c FROM payments p JOIN orders o ON o.id=p.order_id WHERE o.coop_id=? AND p.status='EN_REVISION'").c,
    buses: db.prepare("SELECT status, COUNT(*) c FROM buses WHERE coop_id=? GROUP BY status").all(cid),
    alerts: [
      ...db.prepare("SELECT 'Revisión técnica por vencer: bus ' || number || ' (' || tech_review_expires || ')' a FROM buses WHERE coop_id=? AND status='ACTIVO' AND tech_review_expires IS NOT NULL AND tech_review_expires <= ?").all(cid, addDays(d, 30)).map(r => r.a),
      ...db.prepare("SELECT 'Licencia por vencer: ' || nombres || ' ' || apellidos || ' (' || license_expires || ')' a FROM users WHERE coop_id=? AND role='BUS' AND active=1 AND license_expires IS NOT NULL AND license_expires <= ?").all(cid, addDays(d, 30)).map(r => r.a),
    ],
  });
});
router.get('/coop/reports/sales', read, (req, res) => {
  const cid = coopId(req), { from, to } = range(req);
  const base = "FROM tickets t JOIN orders o ON o.id=t.order_id JOIN trips tr ON tr.id=t.trip_id JOIN frequencies f ON f.id=tr.frequency_id WHERE o.coop_id=? AND t.status IN ('VALIDO','ABORDADO','BAJO') AND substr(o.paid_at,1,10) BETWEEN ? AND ?";
  const out = {
    from, to,
    totals: db.prepare(`SELECT COUNT(*) tickets, COALESCE(SUM(t.total_cents),0) revenue, COALESCE(SUM(t.discount_cents),0) discounts, COALESCE(SUM(t.fee_cents),0) fees ${base}`).get(cid, from, to),
    by_day: db.prepare(`SELECT substr(o.paid_at,1,10) day, COUNT(*) tickets, SUM(t.total_cents) revenue ${base} GROUP BY 1 ORDER BY 1`).all(cid, from, to),
    by_channel: db.prepare(`SELECT o.channel, COUNT(*) tickets, SUM(t.total_cents) revenue ${base} GROUP BY 1`).all(cid, from, to),
    by_method: db.prepare(`SELECT COALESCE(o.method,'-') method, COUNT(*) tickets, SUM(t.total_cents) revenue ${base} GROUP BY 1`).all(cid, from, to),
    by_category: db.prepare(`SELECT t.category, COUNT(*) tickets, SUM(t.total_cents) revenue ${base} GROUP BY 1`).all(cid, from, to),
    by_route: db.prepare(`SELECT oc.name||' → '||dc.name route, COUNT(*) tickets, SUM(t.total_cents) revenue ${base.replace('WHERE', 'JOIN terminals ot ON ot.id=f.origin_terminal_id JOIN cities oc ON oc.id=ot.city_id JOIN terminals dt ON dt.id=f.dest_terminal_id JOIN cities dc ON dc.id=dt.city_id WHERE')} GROUP BY 1 ORDER BY revenue DESC LIMIT 15`).all(cid, from, to),
    by_office: db.prepare(`SELECT COALESCE(of.name,'(en línea / ruta)') office, COUNT(*) tickets, SUM(t.total_cents) revenue ${base.replace('WHERE', 'LEFT JOIN offices of ON of.id=o.office_id WHERE')} GROUP BY 1 ORDER BY revenue DESC`).all(cid, from, to),
    occupancy: db.prepare(`SELECT ROUND(100.0*SUM(sold)/NULLIF(SUM(cap),0),1) pct FROM (SELECT (SELECT COUNT(*) FROM tickets x WHERE x.trip_id=tr.id AND x.status IN ('VALIDO','ABORDADO','BAJO')) sold, b.capacity cap FROM trips tr JOIN frequencies f ON f.id=tr.frequency_id JOIN buses b ON b.id=tr.bus_id WHERE f.coop_id=? AND tr.date BETWEEN ? AND ? AND tr.status<>'CANCELADO')`).get(cid, from, to).pct,
    no_show: db.prepare("SELECT COUNT(*) c FROM tickets t JOIN trips tr ON tr.id=t.trip_id JOIN frequencies f ON f.id=tr.frequency_id WHERE f.coop_id=? AND tr.date BETWEEN ? AND ? AND tr.status='FINALIZADO' AND t.status='VALIDO'").get(cid, from, to).c,
  };
  if (req.query.format === 'csv') {
    const rows = [['fecha', 'boletos', 'ingresos_usd'], ...out.by_day.map(r => [r.day, r.tickets, (r.revenue / 100).toFixed(2)])];
    res.type('text/csv').attachment(`ventas_${from}_${to}.csv`).send('﻿' + rows.map(r => r.join(';')).join('\n'));
  } else res.json(out);
});
router.get('/coop/audit', read, (req, res) => {
  const cid = coopId(req);
  res.json(db.prepare('SELECT a.* FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id WHERE u.coop_id=? ORDER BY a.id DESC LIMIT 300').all(cid));
});
router.get('/coop/incidents', read, (req, res) => res.json(db.prepare(`SELECT i.*, t.date, b.number AS bus_number FROM incidents i JOIN trips t ON t.id=i.trip_id JOIN frequencies f ON f.id=t.frequency_id JOIN buses b ON b.id=t.bus_id WHERE f.coop_id=? ORDER BY i.id DESC LIMIT 200`).all(coopId(req))));
module.exports = router; module.exports.genLayout = genLayout; module.exports.syncSeats = syncSeats; module.exports.autoFares = autoFares;
