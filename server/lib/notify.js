const { db } = require('../db');
const { nowLocal } = require('./util');
let transporter = null;
if (process.env.SMTP_HOST) {
  try { transporter = require('nodemailer').createTransport({ host: process.env.SMTP_HOST, port: +(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true', auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined }); } catch (e) { console.warn('SMTP no disponible:', e.message); }
}
/** Registra el correo en email_log (bandeja local) y lo envía si hay SMTP configurado */
function email(to, subject, body) {
  if (!to) return;
  const r = db.prepare('INSERT INTO email_log(to_addr,subject,body,sent,created_at) VALUES(?,?,?,0,?)').run(to, subject, body, nowLocal());
  if (transporter) {
    transporter.sendMail({ from: process.env.MAIL_FROM || 'RutaEC <no-reply@rutaec.test>', to, subject, text: body })
      .then(() => db.prepare('UPDATE email_log SET sent=1 WHERE id=?').run(r.lastInsertRowid))
      .catch(e => db.prepare('UPDATE email_log SET error=? WHERE id=?').run(String(e.message), r.lastInsertRowid));
  }
}
function notify(userId, title, body, link, mail = true) {
  if (!userId) return;
  db.prepare('INSERT INTO notifications(user_id,title,body,link,created_at) VALUES(?,?,?,?,?)').run(userId, title, body || '', link || '', nowLocal());
  if (mail) { const u = db.prepare('SELECT email FROM users WHERE id=?').get(userId); if (u) email(u.email, title, body || title); }
}
/** Avisa al personal de la cooperativa y, si se incluye OFFICE, a los oficinistas de la ventanilla global (HU-48). */
function notifyRole(coopId, roles, title, body, link) {
  for (const u of db.prepare(`SELECT id FROM users WHERE active=1 AND role IN (${roles.map(() => '?').join(',')}) AND (coop_id=? OR (role='OFFICE' AND coop_id IS NULL))`).all(...roles, coopId)) notify(u.id, title, body, link, false);
}
/* Protección de datos personales (LOPDP, HU-45): la bitácora nunca guarda estos campos en claro */
const SECRET_KEYS = new Set(['password', 'password_hash', 'temp_password', 'reset_token', 'birth_date', 'conadis_number']);
const MASK_KEYS = new Set(['cedula', 'holder_id']);
function redact(v, depth = 0) {
  if (v == null || typeof v !== 'object' || depth > 4) return v;
  if (Array.isArray(v)) return v.map((x) => redact(x, depth + 1));
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (SECRET_KEYS.has(k)) out[k] = x == null || x === '' ? x : '[protegido]';
    else if (MASK_KEYS.has(k) && x) out[k] = String(x).length > 4 ? '*'.repeat(String(x).length - 4) + String(x).slice(-4) : '****';
    else out[k] = redact(x, depth + 1);
  }
  return out;
}
function audit(req, action, entity, entityId, before, after) {
  const u = req && req.user;
  before = redact(before); after = redact(after);
  db.prepare('INSERT INTO audit_logs(user_id,user_email,action,entity,entity_id,before,after,ip,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(u ? u.id : null, u ? u.email : null, action, entity || null, entityId == null ? null : String(entityId), before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, req && req.ip || null, nowLocal());
}
module.exports = { email, notify, notifyRole, audit, redact };
