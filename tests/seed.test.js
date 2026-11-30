// Escenario de datos para la defensa (HU-46): se ejecuta en su propia base temporal.
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, stop, api, login, db, util, seed } = require('./helpers');

test.before(boot);
test.after(stop);

test('el escenario de defensa carga sin errores y deja lo que el guion necesita', async () => {
  const out = seed.defensa();
  assert.equal(out.moved, 7, 'el bus 50 hace 7 viajes');
  const bus = db.prepare("SELECT id, has_bathroom, capacity FROM buses WHERE number='50'").get();
  assert.deepEqual({ has_bathroom: bus.has_bathroom, capacity: bus.capacity }, { has_bathroom: 1, capacity: 38 });
  assert.equal(db.prepare("SELECT MIN(CAST(label AS INTEGER)) m FROM bus_seats WHERE bus_id=?").get(bus.id).m, 3, 'la numeración empieza en 3');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM bus_seats WHERE bus_id=? AND kind='DISCAPACIDAD'").get(bus.id).n, 2);
  assert.equal(db.prepare("SELECT fs.days FROM frequency_stops fs JOIN frequencies f ON f.id=fs.frequency_id WHERE f.resolution_number='ANT-DEF-2026-050' AND fs.ord=2").get().days, '0011100');
  assert.ok(db.prepare('SELECT COUNT(*) n FROM cooperatives WHERE secondary_color IS NOT NULL').get().n === 4); // HU-51: 4 cooperativas
  const tok = await login('abuela@rutaec.test');
  assert.equal((await api('GET', '/api/auth/me', { token: tok })).status, 200);
  const trip = db.prepare('SELECT id FROM trips WHERE bus_id=? ORDER BY date LIMIT 1').get(bus.id);
  const pub = (await api('GET', `/api/trips/${trip.id}`)).data;
  assert.equal(pub.has_bathroom, 1); assert.equal(pub.coop_color2, '#F2B705');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM users WHERE role='AUDITOR'").get().n, 0);
  void util;
});
