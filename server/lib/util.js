const crypto = require('crypto');
const TZ = process.env.TZ_APP || 'America/Guayaquil';

/** Fecha/hora local (Ecuador) como 'YYYY-MM-DD HH:MM:SS' */
const FMT = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
function nowLocal(d = new Date()) { return FMT.format(d); }
const today = () => nowLocal().slice(0, 10);
function parseLocal(s) { return new Date(s.replace(' ', 'T') + (s.length <= 16 ? ':00' : '') + 'Z'); }
function addMinutes(s, m) { return new Date(parseLocal(s).getTime() + m * 60000).toISOString().slice(0, 19).replace('T', ' '); }
function addDays(dateStr, n) { const d = new Date(dateStr + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function diffMinutes(a, b) { return Math.round((parseLocal(a) - parseLocal(b)) / 60000); }
function dow(dateStr) { const d = new Date(dateStr + 'T00:00:00Z').getUTCDay(); return d === 0 ? 6 : d - 1; } // 0=lunes

const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32
function randCode(n) { const b = crypto.randomBytes(n); let s = ''; for (let i = 0; i < n; i++) s += ALPHA[b[i] % 32]; return s; }

/** Validación de cédula ecuatoriana (módulo 10) */
function validCedula(c) {
  if (!/^\d{10}$/.test(c || '')) return false;
  const prov = parseInt(c.slice(0, 2), 10);
  if (!((prov >= 1 && prov <= 24) || prov === 30)) return false;
  const d = c.split('').map(Number);
  if (d[2] >= 6) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) { let v = d[i] * (i % 2 === 0 ? 2 : 1); if (v > 9) v -= 9; sum += v; }
  return (10 - (sum % 10)) % 10 === d[9];
}
/** Genera una cédula válida a partir de 9 dígitos base (semillas y pruebas) */
function makeCedula(base9) {
  const d = base9.split('').map(Number); let sum = 0;
  for (let i = 0; i < 9; i++) { let v = d[i] * (i % 2 === 0 ? 2 : 1); if (v > 9) v -= 9; sum += v; }
  return base9 + ((10 - (sum % 10)) % 10);
}
function validRuc(r) { return /^\d{13}$/.test(r || '') && r.endsWith('001'); }
function validPlate(p) { return /^[A-Z]{2,3}-\d{3,4}$/.test((p || '').toUpperCase()); }
/* ---- Validaciones de datos (HU-51): las mismas reglas en el servidor y en los formularios (public/js/core.js) ---- */
const onlyDigits = (v) => String(v ?? '').replace(/[\s-]/g, '');
/** Celular ecuatoriano: 10 dígitos que empiezan con 09 (no se aceptan teléfonos fijos) */
const validPhone = (p) => /^09\d{8}$/.test(onlyDigits(p));
/** Nombres y apellidos: letras (con tildes y ñ), espacios, apóstrofo, punto o guion; de 2 a 60 caracteres */
const validName = (s) => /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ' .-]{1,59}$/.test(String(s || '').trim());
/** Enlace http(s) con dominio. Se analiza con URL en vez de una expresión regular: la anterior tardaba de forma
 *  polinómica con textos como «http://!.!.!.…» (alerta de CodeQL, ReDoS). Largo máximo 300. */
function validUrl(u) {
  const s = String(u || '').trim();
  if (!s || s.length > 300 || /\s/.test(s)) return false;
  let x; try { x = new URL(s); } catch { return false; }
  if (x.protocol !== 'https:' && x.protocol !== 'http:') return false;
  const labels = x.hostname.split('.');
  return labels.length >= 2 && labels.every((l) => l.length > 0 && l.length <= 63 && /^[a-z0-9-]+$/i.test(l));
}
const validAccount = (n) => /^\d{6,20}$/.test(onlyDigits(n));
/** Lanza 400 si el valor opcional viene y no cumple; devuelve el valor normalizado o null */
function opt(v, ok, msg, norm = (x) => String(x).trim()) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  if (!ok(v)) throw httpError(400, msg);
  return norm(v);
}
const MSG = { phone: 'debe ser un celular de 10 dígitos que empiece con 09', name: 'solo admite letras, espacios, apóstrofo, punto o guion (2 a 60 caracteres)', url: 'debe ser un enlace que empiece con https://', email: 'no es un correo válido' };
const phoneOpt = (v, label = 'El celular') => opt(v, validPhone, `${label} ${MSG.phone}`, onlyDigits);
const nameReq = (v, label) => { if (!validName(v)) throw httpError(400, `${label} ${MSG.name}`); return String(v).trim(); };
/** Correo: una sola @, sin espacios y dominio con al menos un punto. Sin expresión regular por la misma razón que validUrl
 *  (el patrón anterior tenía el mismo riesgo de tiempo polinómico). Largo máximo 254 (RFC 5321). */
function validEmail(e) {
  const s = String(e || '');
  if (!s || s.length > 254 || /\s/.test(s)) return false;
  const at = s.indexOf('@');
  if (at < 1 || at !== s.lastIndexOf('@')) return false;
  const labels = s.slice(at + 1).split('.');
  return labels.length >= 2 && labels.every((l) => l.length > 0);
}
const money = (c) => (c < 0 ? '-$ ' : '$ ') + Math.abs(c / 100).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); // guía de estilo (HU-43)
const hhmm = (s) => s.slice(11, 16);
function httpError(status, message, code) { const e = new Error(message); e.status = status; e.code = code; return e; }
/** Tipo de restricción violada. node:sqlite no usa SQLITE_CONSTRAINT_* en err.code: el dato real está en err.errcode (códigos extendidos de SQLite). */
const SQLITE_CONSTRAINT = { 19: 'CONSTRAINT', 275: 'CHECK', 787: 'FOREIGNKEY', 1299: 'NOTNULL', 1555: 'UNIQUE', 1811: 'TRIGGER', 2067: 'UNIQUE' };
function constraintKind(e) { return e && (SQLITE_CONSTRAINT[e.errcode] || (/^SQLITE_CONSTRAINT_(\w+)/.exec(e.code || '') || [])[1] || null); }

module.exports = { onlyDigits, validPhone, validName, validUrl, validAccount, opt, MSG, phoneOpt, nameReq, nowLocal, today, parseLocal, addMinutes, addDays, diffMinutes, dow, randCode, validCedula, makeCedula, validRuc, validPlate, validEmail, money, hhmm, httpError, constraintKind, TZ };
