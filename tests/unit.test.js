const test = require('node:test');
const assert = require('node:assert/strict');
process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'rutaec-u-'));
const u = require('../server/lib/util');
const { generateRotation, findConflicts } = require('../server/lib/rotation');
const { priceTicket } = require('../server/lib/core');
const { autoFares } = require('../server/routes/coop');

test('cédula ecuatoriana: válida e inválida', () => {
  assert.equal(u.validCedula(u.makeCedula('171234567')), true);
  assert.equal(u.validCedula('1712345678'), false);
  assert.equal(u.validCedula('9912345678'), false);
  assert.equal(u.validCedula('abc'), false);
});
test('placa y RUC', () => { assert.ok(u.validPlate('PBA-1234')); assert.ok(!u.validPlate('1234')); assert.ok(u.validRuc('1790012345001')); assert.ok(!u.validRuc('1790012345002')); });
test('fechas locales', () => { assert.equal(u.addDays('2026-02-27', 2), '2026-03-01'); assert.equal(u.dow('2026-10-12'), 0); assert.equal(u.addMinutes('2026-10-11 23:30:00', 45), '2026-10-12 00:15:00'); });
test('precio: descuento sobre tarifa y tasa sin descuento', () => {
  const a = priceTicket({ base: 1000, factorPct: 100, category: 'ADULTO', feeCents: 20 }), m = priceTicket({ base: 1000, factorPct: 100, category: 'MENOR', feeCents: 20 });
  assert.equal(a.total, 1020); assert.equal(m.total, 520);
  assert.equal(priceTicket({ base: 1000, factorPct: 130, seasonPct: 10, feeCents: 0 }).total, 1430);
});
test('rotación: caso del Excel (6 buses, 4 frecuencias) cubre todos los buses y no repite posición', () => {
  const buses = [1, 2, 3, 4, 5, 6].map(id => ({ id })), freqs = [1, 2, 3, 4].map(id => ({ id, days: '1111111' }));
  const r = generateRotation({ buses, frequencies: freqs, start: '2026-10-12', end: '2026-10-17' });
  assert.equal(r.positions, 6); assert.equal(r.parada_count, 2);
  for (let d = 0; d < 6; d++) { const day = r.entries.filter(e => e.date === `2026-10-${12 + d}`); assert.equal(new Set(day.map(e => e.bus_id)).size, 6); assert.equal(day.filter(e => e.frequency_id).length, 4); }
  const bus1 = r.entries.filter(e => e.bus_id === 1).map(e => e.slot); assert.equal(new Set(bus1).size, 6, 'cada bus recorre las 6 posiciones');
});
test('rotación: más frecuencias que buses genera advertencia', () => {
  const r = generateRotation({ buses: [{ id: 1 }, { id: 2 }], frequencies: [1, 2, 3].map(id => ({ id, days: '1111111' })), start: '2026-10-12', end: '2026-10-14' });
  assert.ok(r.warnings.length === 1); assert.equal(r.entries.filter(e => e.date === '2026-10-12').length, 2);
});
test('conflictos de descanso', () => {
  const c = findConflicts([{ date: 'd', bus_id: 1, frequency_id: 1 }, { date: 'd', bus_id: 1, frequency_id: 2 }], { 1: { depart_time: '07:00', duration_min: 240 }, 2: { depart_time: '11:30', duration_min: 60 } }, 60);
  assert.equal(c.length, 1);
});
test('tarifas proporcionales a km', () => {
  const f = autoFares([{ km: 0 }, { km: 100 }, { km: 200 }], 1000);
  assert.deepEqual(f.map(x => x.price_cents), [500, 1000, 500]);
});
test('genLayout: pasajeros desde el asiento 3 y baño resta 2 asientos (HU-37)', () => {
  const { genLayout } = require('../server/routes/coop');
  const conBano = genLayout({ total_seats: 40, cols: 4, has_bathroom: true });
  assert.equal(conBano.length, 38);
  assert.equal(conBano[0].label, '3');
  assert.equal(conBano[conBano.length - 1].label, '40');
  assert.equal(new Set(conBano.map((s) => s.label)).size, 38, 'etiquetas únicas');
  assert.equal(genLayout({ total_seats: 40, cols: 4 }).length, 40);
  assert.equal(genLayout({ rows: 10, cols: 4 })[0].label, '3', 'compatibilidad con plantillas por filas');
  assert.throws(() => genLayout({ total_seats: 5 }), /entre 10 y 70/);
});

test('categoría calculada en el servidor y VIP con descuento (HU-41)', () => {
  const { resolveCategory, priceTicket: pt } = require('../server/lib/core');
  assert.equal(resolveCategory({ birth_date: '1961-11-24' }, '2026-11-24'), 'TERCERA_EDAD', 'cumple 65 el día del viaje');
  assert.equal(resolveCategory({ birth_date: '1961-11-25' }, '2026-11-24'), 'ADULTO', 'cumple 65 un día después');
  assert.equal(resolveCategory({ birth_date: '2010-01-01' }, '2026-11-24'), 'MENOR');
  assert.equal(resolveCategory({ birth_date: '1990-01-01', conadis_number: '1712345678', conadis_declared: true }, '2026-11-24'), 'DISCAPACIDAD');
  assert.equal(resolveCategory({ birth_date: '1990-01-01', conadis_number: '1712345678' }, '2026-11-24'), 'ADULTO', 'sin declaración no hay descuento');
  assert.equal(resolveCategory({ category: 'TERCERA_EDAD' }, '2026-11-24'), 'ADULTO', 'se ignora la categoría enviada');
  const pr = pt({ base: 1000, factorPct: 130, seasonPct: 0, category: 'TERCERA_EDAD', feeCents: 20 });
  assert.equal(pr.base - pr.discount, 650, '$10,00 × 1,30 × 0,50 = $6,50'); assert.equal(pr.total, 670, 'la tasa no lleva descuento');
});

test('parada actual según la hora (HU-42)', () => {
  const { currentStop } = require('../server/lib/core');
  const trip = { depart_at: '2026-11-25 08:00:00', started_at: null, stops: [{ ord: 0, minutes: 0 }, { ord: 1, minutes: 60 }, { ord: 2, minutes: 120 }, { ord: 3, minutes: 200 }] };
  assert.equal(currentStop(trip, '2026-11-25 07:30:00'), 0, 'antes de salir');
  assert.equal(currentStop(trip, '2026-11-25 09:10:00'), 1);
  assert.equal(currentStop(trip, '2026-11-25 12:00:00'), 2, 'nunca devuelve el destino');
});

test('reglas de validación de datos (HU-51)', () => {
  const u = require('../server/lib/util');
  assert.ok(u.validPhone('0991234567')); assert.ok(u.validPhone('099 123 4567'));
  for (const bad of ['022345678', '02 380 1000', '099123456', '09912345678', '+593991234567', '1991234567', 'abc']) assert.ok(!u.validPhone(bad), bad);
  assert.ok(u.validName('María José')); assert.ok(u.validName("D'Alembert-Ñúñez"));
  for (const bad of ['A', 'Juan2', 'x@y', '']) assert.ok(!u.validName(bad), bad);
  assert.ok(u.validUrl('https://facebook.com/rutaec')); assert.ok(!u.validUrl('facebook')); assert.ok(!u.validUrl('javascript:alert(1)'));
  assert.ok(u.validAccount('2200123456')); assert.ok(!u.validAccount('22-ABC')); assert.ok(!u.validAccount('123'));
});

test('validaciones sin expresiones regulares vulnerables (ReDoS, CodeQL) (HU-51)', () => {
  const u = require('../server/lib/util');
  const evil = 'http://' + '!.'.repeat(50000) + ' ', evilMail = 'a@' + '!.'.repeat(50000) + '@';
  const t0 = Date.now(); assert.equal(u.validUrl(evil), false); assert.equal(u.validEmail(evilMail), false);
  assert.ok(Date.now() - t0 < 200, 'responde al instante con entradas maliciosas');
  for (const ok of ['https://facebook.com/rutaec', 'http://www.instagram.com/x?y=1', 'https://tiktok.com/@rutaec']) assert.ok(u.validUrl(ok), ok);
  for (const bad of ['facebook', 'https://', 'https://localhost', 'ftp://a.com', 'https://a..com', 'https://exa mple.com']) assert.ok(!u.validUrl(bad), bad);
  for (const ok of ['ana@example.com', 'a.b+c@sub.dominio.ec']) assert.ok(u.validEmail(ok), ok);
  for (const bad of ['', 'ana', 'ana@', '@x.com', 'ana@x', 'a@b@c.com', 'ana @x.com', 'ana@x..com']) assert.ok(!u.validEmail(bad), bad);
});
