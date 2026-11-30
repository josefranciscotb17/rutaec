const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, stop, api, login, db, util } = require('./helpers');

test.before(boot);
test.after(stop);

test('configuración pública y catálogo', async () => {
  const c = await api('GET', '/api/config'); assert.equal(c.status, 200); assert.equal(c.data.site_name, 'RutaEC');
  const cat = await api('GET', '/api/catalog'); assert.ok(cat.data.cities.length >= 10); assert.ok(cat.data.coops.length === 4); // HU-51: Ruta Nacional
});

test('login: credenciales incorrectas y bloqueo', async () => {
  const bad = await api('POST', '/api/auth/login', { body: { email: 'cliente4@rutaec.test', password: 'mala' } });
  assert.equal(bad.status, 401);
  for (let i = 0; i < 5; i++) await api('POST', '/api/auth/login', { body: { email: 'cliente3@rutaec.test', password: 'x' + i } });
  const locked = await api('POST', '/api/auth/login', { body: { email: 'cliente3@rutaec.test', password: 'Demo1234!' } });
  assert.equal(locked.status, 423);
});

test('registro valida cédula ecuatoriana', async () => {
  const r = await api('POST', '/api/auth/register', { body: { email: 'nuevo@ejemplo.com', password: 'Clave1234', cedula: '1234567890', nombres: 'A', apellidos: 'B', accept: true } });
  assert.equal(r.status, 400);
  const ok = await api('POST', '/api/auth/register', { body: { email: 'nuevo@ejemplo.com', password: 'Clave1234', cedula: util.makeCedula('171234567'), nombres: 'Nuevo', apellidos: 'Usuario', accept: true } });
  assert.equal(ok.status, 201); assert.ok(ok.data.token);
});

let flow = {};
test('flujo completo: buscar → reservar → comprobante → aprobar → boleto → QR → escaneo', async () => {
  const cat = (await api('GET', '/api/catalog')).data, id = (n) => cat.cities.find(c => c.name === n).id;
  const date = util.addDays(util.today(), 2);
  const s = await api('GET', `/api/search?origin=${id('Quito')}&dest=${id('Ambato')}&date=${date}`);
  assert.equal(s.status, 200); assert.ok(s.data.length >= 3, 'hay viajes Quito → Ambato');
  const card = s.data.find(x => x.free_seats >= 3);
  const seats = (await api('GET', `/api/trips/${card.trip_id}/seats?from=${card.from_ord}&to=${card.to_ord}`)).data.seats.filter(x => x.status === 'libre').slice(0, 2);
  const tok = await login('cliente@rutaec.test');
  const mk = (seat, i) => ({ seatId: seat.id, cedula: util.makeCedula('1720' + (30000 + i * 7 + Date.now() % 1000).toString().slice(0, 5)), nombres: 'Pasajero', apellidos: 'Prueba ' + 'ABCDEFGHIJ'[i], email: `p${i}@example.com`, birth_date: i ? '2016-03-10' : '1990-03-10' });
  const o = await api('POST', '/api/orders', { token: tok, body: { tripId: card.trip_id, from: card.from_ord, to: card.to_ord, passengers: seats.map(mk) } });
  assert.equal(o.status, 201, JSON.stringify(o.data)); assert.equal(o.data.status, 'RESERVADO');
  const minor = o.data.tickets.find(t => t.category === 'MENOR'), adult = o.data.tickets.find(t => t.category === 'ADULTO');
  assert.ok(minor.total_cents < adult.total_cents, 'el menor paga menos (descuento sobre la tarifa)');
  // los asientos ya no están libres
  const again = await api('POST', '/api/orders', { token: await login('cliente2@rutaec.test'), body: { tripId: card.trip_id, from: card.from_ord, to: card.to_ord, passengers: [mk(seats[0], 9)] } });
  assert.equal(again.status, 409);
  await api('POST', `/api/orders/${o.data.id}/pay`, { token: tok, body: { method: 'TRANSFERENCIA' } });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const fd = new FormData(); fd.append('file', new Blob([png], { type: 'image/png' }), 'c.png'); fd.append('reference', 'REF-' + Date.now()); fd.append('amount', (o.data.total_cents / 100).toFixed(2)); fd.append('bank', 'Banco Pichincha'); fd.append('paid_date', util.today());
  const pr = await api('POST', `/api/orders/${o.data.id}/proof`, { token: tok, form: fd });
  assert.equal(pr.status, 200, JSON.stringify(pr.data)); assert.equal(pr.data.status, 'EN_REVISION');
  // el cliente aún no tiene boleto emitido
  assert.equal((await api('GET', `/api/tickets/${o.data.tickets[0].id}/pdf`, { token: tok })).status, 409);
  const off = await login('oficina.andina@rutaec.test');
  const pend = await api('GET', '/api/office/payments', { token: off });
  const pay = pend.data.find(p => p.order_id === o.data.id); assert.ok(pay, 'el pago aparece en revisión');
  const ap = await api('POST', `/api/office/payments/${pay.id}/approve`, { token: off }); assert.equal(ap.status, 200, JSON.stringify(ap.data));
  const mine = (await api('GET', '/api/tickets/mine', { token: tok })).data;
  const t = mine.find(x => x.order_id === o.data.id || x.id === o.data.tickets[0].id); assert.ok(t); assert.equal(t.status, 'VALIDO'); assert.ok(t.number);
  const png2 = await api('GET', `/api/tickets/${t.id}/qr.png`, { token: tok, raw: true }); assert.equal(png2.headers.get('content-type'), 'image/png');
  const pdf = await api('GET', `/api/tickets/${t.id}/pdf`, { token: tok, raw: true }); assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await pdf.arrayBuffer()).slice(0, 4).toString(), '%PDF');
  const prn = await api('GET', `/api/tickets/${t.id}/print`, { token: off, raw: true }); assert.equal(prn.status, 200); assert.equal(prn.headers.get('content-type'), 'application/pdf', 'la ventanilla imprime el boleto PDF A5 (HU-50)');
  assert.equal((await api('GET', `/api/tickets/${t.id}/print`, { token: tok })).status, 403, 'el cliente no imprime por la ruta de oficina');
  // QR público
  const row = db.prepare('SELECT public_id||qr_tag AS code FROM tickets WHERE id=?').get(t.id);
  const v = await api('GET', `/api/verify/${row.code}`); assert.equal(v.data.valid, true);
  const page = await api('GET', `/v/${row.code}`); assert.match(page.data, /BOLETO VÁLIDO/);
  assert.equal((await api('GET', `/api/verify/${row.code.slice(0, 33)}X`)).data.valid, false, 'QR alterado no valida');
  // chofer escanea: una sola vez
  const trip = db.prepare('SELECT * FROM trips WHERE id=?').get(card.trip_id), drv = db.prepare('SELECT email FROM users WHERE id=?').get(trip.driver_id);
  const dt = await login(drv.email);
  const s1 = await api('POST', '/api/driver/scan', { token: dt, body: { tripId: trip.id, code: `http://localhost/v/${row.code}` } }); assert.equal(s1.data.result, 'VALIDO');
  const s2 = await api('POST', '/api/driver/scan', { token: dt, body: { tripId: trip.id, code: row.code } }); assert.equal(s2.data.result, 'YA_USADO');
  const other = db.prepare("SELECT id FROM trips WHERE id<>? AND driver_id=? AND status='PROGRAMADO' LIMIT 1").get(trip.id, trip.driver_id);
  if (other) assert.equal((await api('POST', '/api/driver/scan', { token: dt, body: { tripId: other.id, code: row.code } })).data.result, 'OTRO_VIAJE');
  flow = { tok, off, tripId: trip.id, ticketId: t.id };
});

test('rechazo de comprobante devuelve la orden a RESERVADO con gracia', async () => {
  const off = await login('oficina.andina@rutaec.test');
  const list = (await api('GET', '/api/office/payments', { token: off })).data;
  assert.ok(list.length >= 1, 'el seed deja un comprobante en revisión');
  const r = await api('POST', `/api/office/payments/${list[0].id}/reject`, { token: off, body: { reason: 'Monto incorrecto' } });
  assert.equal(r.status, 200);
  const o = db.prepare('SELECT status, expires_at FROM orders WHERE id=?').get(list[0].order_id);
  assert.equal(o.status, 'RESERVADO'); assert.ok(o.expires_at);
});

test('permisos: cliente no accede a oficina, admin ni cooperativa; cooperativas aisladas', async () => {
  const c = await login('cliente2@rutaec.test');
  for (const u of ['/api/office/payments', '/api/coop/buses', '/api/admin/stats', '/api/driver/trips']) assert.equal((await api('GET', u, { token: c })).status, 403, u);
  assert.equal((await api('GET', '/api/orders/mine')).status, 401);
  const g1 = await login('gerente.andina@rutaec.test'), g2 = await login('gerente.costaazul@rutaec.test');
  const b1 = (await api('GET', '/api/coop/buses', { token: g1 })).data, b2 = (await api('GET', '/api/coop/buses', { token: g2 })).data;
  assert.ok(b1.length === 7 && b2.length === 5 && !b1.some(x => b2.find(y => y.id === x.id)));
  assert.equal((await api('PUT', `/api/coop/buses/${b1[0].id}`, { token: g2, body: { status: 'BAJO' } })).status, 404);
});

test('venta en oficina en efectivo exige caja abierta y cuadra el cierre', async () => {
  // Oficinista nuevo, sin caja abierta (los oficinistas del seed ya tienen su caja del día)
  db.prepare("INSERT INTO users(email,nombres,apellidos,password_hash,role) VALUES('caja.nueva@rutaec.test','Caja','Nueva',?,'OFFICE')").run(require('bcryptjs').hashSync('Demo1234!', 4));
  const off = await login('caja.nueva@rutaec.test');
  const date = util.addDays(util.today(), 3);
  const trips = (await api('GET', `/api/office/trips?date=${date}`, { token: off })).data; assert.ok(trips.length);
  const t = trips[0];
  const seat = (await api('GET', `/api/office/trips/${t.id}/seats?from=0&to=${t.stops.length - 1}`, { token: off })).data.seats.find(s => s.status === 'libre');
  const body = { tripId: t.id, from: 0, to: t.stops.length - 1, method: 'EFECTIVO', received_cents: 5000, passengers: [{ seatId: seat.id, cedula: util.makeCedula('171111111'), nombres: 'Cliente', apellidos: 'Mostrador', category: 'ADULTO' }] };
  const noCash = await api('POST', '/api/office/sale', { token: off, body });
  assert.equal(noCash.status, 409); assert.equal(noCash.data.code, 'CASH_CLOSED');
  assert.equal((await api('POST', '/api/office/cash/open', { token: off, body: { opening_cents: 2000 } })).status < 300, true);
  const sale = await api('POST', '/api/office/sale', { token: off, body }); assert.equal(sale.status, 201, JSON.stringify(sale.data)); assert.equal(sale.data.status, 'PAGADO');
  assert.equal(sale.data.change_cents, 5000 - sale.data.total_cents);
  const close = await api('POST', '/api/office/cash/close', { token: off, body: { counted_cents: 2000 + sale.data.total_cents } });
  assert.equal(close.status, 200, JSON.stringify(close.data));
});

test('cooperativa: crear frecuencia con tarifas, hoja de ruta con rotación y publicar', async () => {
  const g = await login('gerente.sierraverde@rutaec.test');
  const terms = (await api('GET', '/api/coop/terminals', { token: g })).data, tid = (n) => terms.find(t => t.city === n).id;
  const group = (await api('GET', '/api/coop/bus-groups', { token: g })).data[0];
  const fb = { depart_time: '18:00', duration_min: 180, stops: [{ terminal_id: tid('Cuenca'), km: 0 }, { terminal_id: tid('Machala'), km: 160 }], auto_fare_cents: 600 };
  assert.equal((await api('POST', '/api/coop/frequencies', { token: g, body: { ...fb, group_id: group.id } })).status, 400, 'sin resolución de la ANT');
  const f = await api('POST', '/api/coop/frequencies', { token: g, body: { ...fb, group_id: group.id, resolution_number: 'ANT-2026-0451' } });
  assert.equal(f.data.fares.length, 1); assert.equal(f.data.fares[0].price_cents, 600);
  const start = util.addDays(util.today(), 20), end = util.addDays(util.today(), 23);
  const pv = await api('POST', '/api/coop/route-sheets/preview', { token: g, body: { group_id: group.id, start_date: start, end_date: end } });
  assert.equal(pv.status, 200); assert.ok(pv.data.warnings.length >= 1, 'hay 6 frecuencias para 5 buses');
  const per = new Set(); pv.data.entries.filter(e => e.date === start).forEach(e => { assert.ok(!per.has(e.bus_id), 'un bus no repite posición el mismo día'); per.add(e.bus_id); });
  const sv = await api('POST', '/api/coop/route-sheets', { token: g, body: { group_id: group.id, start_date: start, end_date: end, entries: pv.data.entries } });
  assert.equal(sv.status, 201, JSON.stringify(sv.data));
  const pub = await api('POST', `/api/coop/route-sheets/${sv.data.id}/publish`, { token: g, body: { force: true } });
  assert.equal(pub.status, 200, JSON.stringify(pub.data)); assert.ok(pub.data.created > 0);
});

test('reportes y administración', async () => {
  const g = await login('gerente.andina@rutaec.test');
  const r = await api('GET', '/api/coop/reports/sales', { token: g }); assert.equal(r.status, 200); assert.ok(r.data.totals.tickets > 0);
  const csv = await api('GET', '/api/coop/reports/sales?format=csv', { token: g }); assert.match(csv.data, /fecha;boletos/);
  const sa = await login('admin@rutaec.test');
  assert.equal((await api('GET', '/api/admin/stats', { token: sa })).status, 200);
  const bad = await api('PUT', '/api/admin/settings', { token: sa, body: { primary_color: 'rojo' } }); assert.equal(bad.status, 400);
  assert.equal((await api('PUT', '/api/admin/settings', { token: sa, body: { site_name: 'RutaEC', reserve_minutes: 5 } })).status, 200);
  assert.equal((await api('GET', '/api/admin/audit', { token: sa })).status, 200);
});

test('el Administrador no opera dentro de las cooperativas (HU-34)', async () => {
  const sa = await login('admin@rutaec.test');
  assert.equal((await api('GET', '/api/coop/buses', { token: sa })).status, 403);
  assert.equal((await api('GET', '/api/coop/buses?coop_id=1', { token: sa })).status, 403);
  assert.equal((await api('GET', '/api/office/trips', { token: sa })).status, 403);
  assert.equal((await api('GET', '/api/admin/cooperatives', { token: sa })).status, 200);
  const g = await login('gerente.andina@rutaec.test');
  assert.equal((await api('GET', '/api/coop/buses', { token: g })).status, 200);
  assert.equal((await api('GET', '/api/admin/stats', { token: g })).status, 403);
});

test('alta de cooperativas: duplicados responden 409 y no 500 (HU-35)', async () => {
  const sa = await login('admin@rutaec.test');
  const ok = await api('POST', '/api/admin/cooperatives', { token: sa, body: { name: 'Cooperativa Demo', ruc: '1799988877001', color: '#112233' } });
  assert.equal(ok.status, 201);
  assert.equal((await api('POST', '/api/admin/cooperatives', { token: sa, body: { name: 'Otra', ruc: '1799988877001' } })).status, 409);
  assert.equal((await api('POST', '/api/admin/cooperatives', { token: sa, body: { name: 'cooperativa demo', ruc: '1799988866001' } })).status, 409);
  assert.equal((await api('POST', '/api/admin/cooperatives', { token: sa, body: { name: 'Sin RUC' } })).status, 400);
  assert.equal((await api('POST', '/api/admin/cooperatives', { token: sa, body: { name: 'Color malo', ruc: '1799988855001', color: 'rojo' } })).status, 400);
});

test('alta de buses: datos obligatorios y placa duplicada (HU-35)', async () => {
  const g = await login('gerente.andina@rutaec.test');
  const groups = (await api('GET', '/api/coop/bus-groups', { token: g })).data;
  const bus = { number: '901', plate: 'PBA-1234', chassis_brand: 'Hino', body_brand: 'Olímpica', year: 2022, group_id: groups[0].id };
  assert.equal((await api('POST', '/api/coop/buses', { token: g, body: { ...bus, group_id: null } })).status, 400);
  assert.equal((await api('POST', '/api/coop/buses', { token: g, body: bus })).status, 201);
  assert.equal((await api('POST', '/api/coop/buses', { token: g, body: { ...bus, number: '902' } })).status, 409);
  assert.equal((await api('POST', '/api/coop/buses', { token: g, body: { ...bus, plate: 'PBA-1235' } })).status, 409);
});

test('roles oficiales y CHECK de cooperativa (HU-36)', async () => {
  const ins = (role, coop, crew) => db.prepare('INSERT INTO users(email,nombres,apellidos,password_hash,role,coop_id,crew_position) VALUES(?,?,?,?,?,?,?)').run(`x${Math.random()}@t.ec`, 'A', 'B', 'h', role, coop, crew);
  assert.throws(() => ins('BUS', 1, null), /CHECK/);
  assert.throws(() => ins('BUS', null, 'CHOFER'), /CHECK/);
  assert.throws(() => ins('COOP_ADMIN', null, null), /CHECK/);
  assert.throws(() => ins('CLIENT', 1, null), /CHECK/);
  assert.throws(() => ins('AUDITOR', null, null), /CHECK/);
  const roles = db.prepare('SELECT DISTINCT role FROM users ORDER BY role').all().map((r) => r.role);
  assert.deepEqual(roles, ['BUS', 'CLIENT', 'COOP_ADMIN', 'OFFICE', 'SUPERADMIN']);
  const chofer = await login('chofer1.andina@rutaec.test');
  assert.equal((await api('GET', '/api/driver/trips', { token: chofer })).status, 200);
  const g = await login('gerente.andina@rutaec.test');
  // HU-51: un solo rol Bus; ya no se pide chofer o ayudante
  const bus = await api('POST', '/api/coop/users', { token: g, body: { nombres: 'Ana', apellidos: 'Ruiz', email: 'bus.unico@t.ec', role: 'BUS' } });
  assert.equal(bus.status, 201);
});

test('ventanilla global: el oficinista vende y valida pagos de todas las cooperativas (HU-48)', async () => {
  const off = await login('oficina.andina@rutaec.test');
  const date = util.addDays(util.today(), 4);
  const all = (await api('GET', `/api/office/trips?date=${date}`, { token: off })).data;
  assert.equal(new Set(all.map((t) => t.coop_id)).size, 4, 've salidas de las 4 cooperativas'); // HU-51: Ruta Nacional
  const costa = db.prepare("SELECT id FROM cooperatives WHERE short_name LIKE '%Costa%'").get().id;
  const only = (await api('GET', `/api/office/trips?date=${date}&coop_id=${costa}`, { token: off })).data;
  assert.ok(only.length && only.every((t) => t.coop_id === costa), 'filtro por cooperativa');
  const t = only[0];
  const seat = (await api('GET', `/api/office/trips/${t.id}/seats?from=0&to=${t.stops.length - 1}`, { token: off })).data.seats.find((s) => s.status === 'libre');
  await api('POST', '/api/office/cash/open', { token: off, body: { opening_cents: 0 } });
  const sale = await api('POST', '/api/office/sale', { token: off, body: { tripId: t.id, from: 0, to: t.stops.length - 1, method: 'EFECTIVO', passengers: [{ seatId: seat.id, cedula: util.makeCedula('171234567'), nombres: 'Ana', apellidos: 'Global', category: 'ADULTO' }] } });
  assert.equal(sale.status, 201, JSON.stringify(sale.data));
  assert.equal(db.prepare('SELECT coop_id FROM orders WHERE id=?').get(sale.data.id).coop_id, costa, 'la venta queda en la cooperativa dueña del viaje');
  const g = await login('gerente.andina@rutaec.test');
  assert.equal((await api('GET', `/api/office/trips/${t.id}/seats?from=0&to=1`, { token: g })).status, 404, 'la cooperativa sigue aislada');
  const pays = (await api('GET', '/api/office/payments', { token: off })).data;
  assert.ok(pays.every((p) => p.coop_name && Array.isArray(p.bank_accounts)), 'cada pago trae su cooperativa y cuentas');
  assert.throws(() => db.prepare("UPDATE users SET coop_id=1 WHERE email='oficina.andina@rutaec.test'").run(), /OFFICE_GLOBAL/);
  const sa = await login('admin@rutaec.test');
  const nu = await api('POST', '/api/admin/users', { token: sa, body: { nombres: 'Olga', apellidos: 'Ventanilla', email: 'olga.ventanilla@t.ec', role: 'OFFICE', perm_void: 1 } });
  assert.equal(nu.status, 201, JSON.stringify(nu.data));
  const olga = db.prepare('SELECT role, coop_id, perm_void FROM users WHERE email=?').get('olga.ventanilla@t.ec');
  assert.deepEqual({ ...olga }, { role: 'OFFICE', coop_id: null, perm_void: 1 });
  assert.equal((await api('POST', '/api/coop/users', { token: g, body: { nombres: 'X', apellidos: 'Y', email: 'x.of@t.ec', role: 'OFFICE' } })).status, 400, 'la cooperativa ya no crea oficinistas');
});

test('asientos: tipo por asiento, baño y sin renumerar con boletos vendidos (HU-37)', async () => {
  const g = await login('gerente.andina@rutaec.test');
  const gen = await api('POST', '/api/coop/seat-templates/generate', { token: g, body: { total_seats: 40, cols: 4, has_bathroom: true } });
  assert.equal(gen.data.layout.length, 38);
  const tpl = await api('POST', '/api/coop/seat-templates', { token: g, body: { name: 'Prueba 40 con baño', layout: gen.data.layout, has_bathroom: 1 } });
  assert.equal(tpl.status, 201, JSON.stringify(tpl.data));
  const group = (await api('GET', '/api/coop/bus-groups', { token: g })).data[0];
  const bus = await api('POST', '/api/coop/buses', { token: g, body: { number: '940', plate: 'PBA-9401', group_id: group.id, chassis_brand: 'Hino', body_brand: 'Picosa', year: 2022, template_id: tpl.data.id } });
  assert.equal(bus.status, 201, JSON.stringify(bus.data));
  const b = db.prepare('SELECT capacity, has_bathroom FROM buses WHERE id=?').get(bus.data.id);
  assert.deepEqual({ ...b }, { capacity: 38, has_bathroom: 1 });
  const seats = (await api('GET', `/api/coop/buses/${bus.data.id}/seats`, { token: g })).data;
  seats[0].kind = 'DISCAPACIDAD'; seats[1].kind = 'BLOQUEADO';
  assert.equal((await api('PUT', `/api/coop/buses/${bus.data.id}/seats`, { token: g, body: { seats } })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM bus_seats WHERE bus_id=? AND sellable=1').get(bus.data.id).n, 37);
  // un bus con boletos vendidos no se renumera
  const sold = db.prepare("SELECT s.bus_id FROM tickets t JOIN bus_seats s ON s.id=t.seat_id JOIN buses b ON b.id=s.bus_id WHERE b.coop_id=1 AND t.status='VALIDO' LIMIT 1").get();
  const cur = (await api('GET', `/api/coop/buses/${sold.bus_id}/seats`, { token: g })).data;
  assert.equal((await api('PUT', `/api/coop/buses/${sold.bus_id}/seats`, { token: g, body: { seats: cur.slice(1) } })).status, 409);
  cur[cur.length - 1].kind = 'VIP';
  assert.equal((await api('PUT', `/api/coop/buses/${sold.bus_id}/seats`, { token: g, body: { seats: cur } })).status, 200, 'cambiar el tipo sí se permite');
});

test('perfil con color secundario y galería de hasta 6 fotos (HU-38)', async () => {
  const g = await login('gerente.andina@rutaec.test');
  assert.equal((await api('PUT', '/api/coop/profile', { token: g, body: { secondary_color: 'rojo' } })).status, 400);
  assert.equal((await api('PUT', '/api/coop/profile', { token: g, body: { secondary_color: '#FFAA00', instagram: 'https://instagram.com/andina' } })).status, 200);
  const pr = (await api('GET', '/api/coop/profile', { token: g })).data;
  assert.equal(pr.secondary_color, '#FFAA00'); assert.equal(pr.instagram, 'https://instagram.com/andina');
  const bus = (await api('GET', '/api/coop/buses', { token: g })).data[0];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const form = (n) => { const fd = new FormData(); for (let i = 0; i < n; i++) fd.append('photos', new Blob([png], { type: 'image/png' }), `f${i}.png`); return fd; };
  assert.equal((await api('POST', `/api/coop/buses/${bus.id}/photos`, { token: g, form: form(7) })).status, 400, 'más de 6 en un envío');
  const up = await api('POST', `/api/coop/buses/${bus.id}/photos`, { token: g, form: form(3) });
  assert.equal(up.status, 201, JSON.stringify(up.data)); assert.equal(up.data.length, 3);
  assert.equal((await api('POST', `/api/coop/buses/${bus.id}/photos`, { token: g, form: form(4) })).status, 400, '3 + 4 supera el máximo');
  const trip = db.prepare("SELECT id FROM trips WHERE bus_id=? AND status='PROGRAMADO' LIMIT 1").get(bus.id);
  const pub = (await api('GET', `/api/trips/${trip.id}`)).data;
  assert.equal(pub.photos.length, 3); assert.equal(pub.coop_color2, '#FFAA00');
  assert.equal((await api('DELETE', `/api/coop/buses/${bus.id}/photos/${up.data[0].id}`, { token: g })).status, 200);
  const g2 = await login('gerente.costaazul@rutaec.test');
  assert.equal((await api('GET', `/api/coop/buses/${bus.id}/photos`, { token: g2 })).status, 404, 'otra cooperativa no ve la galería');
});

test('perfil: nombre y RUC bloqueados y logo visible en búsqueda, viaje y boleto (HU-49)', async () => {
  const g = await login('gerente.sierraverde@rutaec.test');
  const pr = (await api('GET', '/api/coop/profile', { token: g })).data;
  const bad = await api('PUT', '/api/coop/profile', { token: g, body: { name: 'Otro nombre S.A.' } });
  assert.equal(bad.status, 400); assert.equal(bad.data.code, 'COOP_LOCKED');
  assert.equal((await api('PUT', '/api/coop/profile', { token: g, body: { ruc: '1790012345001' } })).status, 400);
  assert.equal((await api('PUT', '/api/coop/profile', { token: g, body: { name: pr.name, ruc: pr.ruc, phone: '0991234567' } })).status, 200, 'enviar los mismos valores sí se permite');
  assert.equal(db.prepare('SELECT name FROM cooperatives WHERE id=?').get(pr.id).name, pr.name);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const fd = new FormData(); fd.append('file', new Blob([png], { type: 'image/png' }), 'logo.png');
  const lg = await api('POST', '/api/coop/logo', { token: g, form: fd }); assert.equal(lg.status, 200);
  const cat = (await api('GET', '/api/catalog')).data;
  assert.equal(cat.coops.find((c) => c.id === pr.id).logo, lg.data.logo);
  const trip = db.prepare("SELECT t.id FROM trips t JOIN frequencies f ON f.id=t.frequency_id WHERE f.coop_id=? AND t.status='PROGRAMADO' LIMIT 1").get(pr.id);
  assert.equal((await api('GET', `/api/trips/${trip.id}`)).data.coop_logo, lg.data.logo);
  const sa = await login('admin@rutaec.test');
  assert.equal((await api('PUT', `/api/admin/cooperatives/${pr.id}`, { token: sa, body: { name: pr.name + ' (corregido)' } })).status, 200, 'el Administrador sí corrige el nombre');
  const tk = db.prepare("SELECT t.id, o.buyer_id FROM tickets t JOIN orders o ON o.id=t.order_id WHERE o.coop_id=? AND t.status='VALIDO' AND o.buyer_id IS NOT NULL LIMIT 1").get(pr.id);
  const buyer = db.prepare('SELECT email FROM users WHERE id=?').get(tk.buyer_id).email;
  const pdf = await api('GET', `/api/tickets/${tk.id}/pdf`, { token: await login(buyer), raw: true });
  assert.equal(pdf.status, 200); assert.equal(Buffer.from(await pdf.arrayBuffer()).slice(0, 4).toString(), '%PDF', 'el PDF se genera con el logo');
});

test('frecuencias por grupo y paradas por día (HU-39)', async () => {
  const g = await login('gerente.sierraverde@rutaec.test');
  const gb = await api('POST', '/api/coop/bus-groups', { token: g, body: { name: 'Grupo B (prueba)' } });
  assert.equal(gb.status, 201);
  const start = util.addDays(util.today(), 30);
  const bus = (await api('GET', '/api/coop/buses', { token: g })).data[0];
  assert.equal((await api('PUT', `/api/coop/buses/${bus.id}`, { token: g, body: { group_id: gb.data.id } })).status, 200);
  const pv = await api('POST', '/api/coop/route-sheets/preview', { token: g, body: { group_id: gb.data.id, start_date: start, end_date: start } });
  assert.equal(pv.status, 400); assert.match(pv.data.error, /frecuencias/, 'el grupo B no hereda frecuencias del grupo A');
  await api('PUT', `/api/coop/buses/${bus.id}`, { token: g, body: { group_id: bus.group_id } });
  // Parada intermedia que solo opera miércoles, jueves y viernes
  const st = db.prepare(`SELECT fs.frequency_id fid, fs.ord, c.id city FROM frequency_stops fs JOIN terminals t ON t.id=fs.terminal_id JOIN cities c ON c.id=t.city_id
    WHERE fs.ord > 0 AND fs.ord < (SELECT MAX(ord) FROM frequency_stops x WHERE x.frequency_id=fs.frequency_id) LIMIT 1`).get();
  db.prepare("UPDATE frequency_stops SET days='0011100' WHERE frequency_id=? AND ord=?").run(st.fid, st.ord);
  const origin = db.prepare('SELECT c.id FROM frequency_stops fs JOIN terminals t ON t.id=fs.terminal_id JOIN cities c ON c.id=t.city_id WHERE fs.frequency_id=? AND fs.ord=0').get(st.fid).id;
  const day = (want) => { for (let i = 1; i <= 8; i++) { const d = util.addDays(util.today(), i); if (util.dow(d) === want) return d; } };
  const found = async (date) => (await api('GET', `/api/search?origin=${origin}&dest=${st.city}&date=${date}`)).data.some((r) => db.prepare('SELECT frequency_id FROM trips WHERE id=?').get(r.trip_id).frequency_id === st.fid);
  assert.equal(await found(day(2)), true, 'el miércoles la parada opera');
  assert.equal(await found(day(0)), false, 'el lunes la parada no opera');
  db.prepare("UPDATE frequency_stops SET days='1111111' WHERE frequency_id=? AND ord=?").run(st.fid, st.ord);
  const terms = (await api('GET', '/api/coop/terminals', { token: g })).data, tid = (n) => terms.find((t) => t.city === n).id;
  const directa = await api('POST', '/api/coop/frequencies', { token: g, body: { group_id: gb.data.id, resolution_number: 'ANT-2026-0999', kind: 'DIRECTA', depart_time: '21:00', duration_min: 300, stops: [{ terminal_id: tid('Cuenca'), km: 0 }, { terminal_id: tid('Machala'), minutes: 120, km: 80 }, { terminal_id: tid('Guayaquil'), km: 250 }], auto_fare_cents: 900 } });
  assert.equal(directa.status, 400, 'una directa no lleva paradas intermedias');
});

test('rutas destacadas con cupo fijado por el Administrador (HU-40)', async () => {
  const sa = await login('admin@rutaec.test'), g = await login('gerente.costaazul@rutaec.test');
  const cid = db.prepare("SELECT coop_id FROM users WHERE email='gerente.costaazul@rutaec.test'").get().coop_id;
  // HU-51: el cupo sale de la compra de espacios que registra el Administrador
  const buy = { slots: 2, amount_cents: 5000, starts_on: util.addDays(util.today(), -1), ends_on: util.addDays(util.today(), 30) };
  assert.equal((await api('POST', `/api/admin/cooperatives/${cid}/featured-purchases`, { token: g, body: buy })).status, 403, 'la cooperativa no registra su compra');
  assert.equal((await api('POST', `/api/admin/cooperatives/${cid}/featured-purchases`, { token: sa, body: buy })).status, 201);
  const fr = (await api('GET', '/api/coop/frequencies', { token: g })).data.filter((f) => f.active);
  assert.equal((await api('POST', '/api/coop/featured-routes', { token: g, body: { frequency_id: fr[0].id } })).status, 201);
  assert.equal((await api('POST', '/api/coop/featured-routes', { token: g, body: { frequency_id: fr[1].id } })).status, 201);
  const third = await api('POST', '/api/coop/featured-routes', { token: g, body: { frequency_id: fr[2].id } });
  assert.equal(third.status, 422); assert.equal(third.data.error, 'Alcanzaste el límite de 2 rutas destacadas que compraste');
  assert.throws(() => db.prepare('INSERT INTO featured_routes(coop_id,frequency_id) VALUES(?,?)').run(cid, fr[2].id), /FEATURED_LIMIT/, 'la base repite la regla');
  const other = db.prepare('SELECT id FROM frequencies WHERE coop_id<>? LIMIT 1').get(cid).id;
  assert.equal((await api('POST', '/api/coop/featured-routes', { token: g, body: { frequency_id: other } })).status, 404, 'no destaca frecuencias de otra cooperativa');
  const cat = (await api('GET', '/api/catalog')).data;
  assert.ok(cat.featured.filter((x) => x.coop_id === cid).length === 2 && cat.featured.length >= 3, 'la portada muestra las destacadas (incluida la del seed)');
  assert.equal((await api('DELETE', `/api/coop/featured-routes/${fr[0].id}`, { token: g })).status, 200);
});

test('el servidor ignora la categoría enviada y cotiza igual que cobra (HU-41)', async () => {
  const off = await login('oficina.andina@rutaec.test');
  const date = util.addDays(util.today(), 5), t = (await api('GET', `/api/office/trips?date=${date}`, { token: off })).data[0];
  const seats = (await api('GET', `/api/office/trips/${t.id}/seats?from=0&to=${t.stops.length - 1}`, { token: off })).data.seats.filter((s) => s.status === 'libre').slice(0, 3);
  const pax = [{ seatId: seats[0].id, cedula: util.makeCedula('170987654'), nombres: 'Rosa', apellidos: 'Mayor', birth_date: '1950-02-01' },
    { seatId: seats[1].id, cedula: util.makeCedula('170987655'), nombres: 'Luis', apellidos: 'Adulto', birth_date: '1990-02-01', category: 'TERCERA_EDAD' }];
  const q = await api('POST', '/api/quote', { body: { tripId: t.id, from: 0, to: t.stops.length - 1, seats: pax } });
  assert.equal(q.status, 200); assert.deepEqual(q.data.seats.map((x) => x.category), ['TERCERA_EDAD', 'ADULTO']);
  await api('POST', '/api/office/cash/open', { token: off, body: { opening_cents: 0 } });
  const sale = await api('POST', '/api/office/sale', { token: off, body: { tripId: t.id, from: 0, to: t.stops.length - 1, method: 'EFECTIVO', passengers: pax } });
  assert.equal(sale.status, 201, JSON.stringify(sale.data));
  assert.deepEqual(sale.data.tickets.map((x) => x.category).sort(), ['ADULTO', 'TERCERA_EDAD']);
  assert.equal(sale.data.total_cents, q.data.total_cents, 'lo cotizado es lo cobrado');
  assert.equal((await api('POST', '/api/office/sale', { token: off, body: { tripId: t.id, from: 0, to: 1, method: 'EFECTIVO', passengers: [{ ...pax[0], seatId: seats[2].id, cedula: util.makeCedula('170987656'), conadis_number: '12' }] } })).status, 400, 'carné con formato inválido');
});

test('funcionalidades no solicitadas retiradas (HU-50)', async () => {
  const off = await login('oficina.andina@rutaec.test'), g = await login('gerente.andina@rutaec.test'), sa = await login('admin@rutaec.test');
  const date = util.addDays(util.today(), 6), t = (await api('GET', `/api/office/trips?date=${date}`, { token: off })).data[0];
  const seat = (await api('GET', `/api/office/trips/${t.id}/seats?from=0&to=${t.stops.length - 1}`, { token: off })).data.seats.find((s) => s.status === 'libre');
  const card = await api('POST', '/api/office/sale', { token: off, body: { tripId: t.id, from: 0, to: t.stops.length - 1, method: 'TARJETA', reference: 'AUT-1', passengers: [{ seatId: seat.id, cedula: util.makeCedula('171515151'), nombres: 'A', apellidos: 'B', birth_date: '1990-01-01' }] } });
  assert.equal(card.status, 400); assert.equal(card.data.code, 'METHOD_DISABLED');
  const cli = await login('cliente@rutaec.test');
  assert.equal((await api('POST', `/api/trips/${t.id}/rating`, { token: cli, body: { stars: 5 } })).status, 404, 'sin calificaciones');
  assert.equal((await api('GET', '/api/coop/seasons', { token: g })).status, 404, 'sin temporadas de cooperativa');
  assert.equal((await api('GET', '/api/admin/seasons', { token: sa })).status, 404, 'sin temporadas globales');
  assert.equal(require('../server/lib/core').seasonPct(1, date), 0, 'el precio no lleva recargo de temporada');
});

test('venta en ruta guarda la parada real de abordaje (HU-42)', async () => {
  const trip = db.prepare(`SELECT t.id, t.driver_id FROM trips t JOIN frequencies f ON f.id=t.frequency_id WHERE f.kind='CON_PARADAS' AND t.status='PROGRAMADO' AND t.date>? AND t.driver_id IS NOT NULL
    AND (SELECT COUNT(*) FROM frequency_stops s WHERE s.frequency_id=f.id) >= 3 ORDER BY t.date LIMIT 1`).get(util.today());
  const drv = await login(db.prepare('SELECT email FROM users WHERE id=?').get(trip.driver_id).email);
  const cur = (await api('GET', `/api/driver/trips/${trip.id}/current-stop`, { token: drv })).data;
  assert.equal(cur.ord, 0, 'antes de salir, la parada actual es el origen');
  db.prepare("UPDATE trips SET status='EN_RUTA', started_at=? WHERE id=?").run(util.nowLocal(), trip.id); // viaje iniciado (la venta en ruta lo exige)
  const man0 = (await api('GET', `/api/driver/trips/${trip.id}/manifest`, { token: drv })).data, last = man0.trip.stops[man0.trip.stops.length - 1].ord, mid = man0.trip.stops[1].ord;
  const free = (await api('GET', `/api/driver/trips/${trip.id}/free-seats?from=${mid}&to=${last}`, { token: drv })).data.seats.filter((s) => s.status === 'libre');
  const pax = (i) => [{ seatId: free[i].id, cedula: util.makeCedula('17' + (2000000 + i)), nombres: 'Pasajero', apellidos: 'Ruta ' + 'ABCDEFGHIJ'[i], birth_date: '1990-05-05' }];
  assert.equal((await api('POST', '/api/driver/sale', { token: drv, body: { tripId: trip.id, boarding_ord: last, to: last, passengers: pax(0) } })).status, 400, 'no se sube en el destino');
  const s1 = await api('POST', '/api/driver/sale', { token: drv, body: { tripId: trip.id, boarding_ord: mid, to: last, passengers: pax(1) } });
  assert.equal(s1.status, 201, JSON.stringify(s1.data));
  const tk = db.prepare('SELECT from_ord, boarding_ord, status FROM tickets WHERE order_id=?').get(s1.data.id);
  assert.deepEqual({ ...tk }, { from_ord: mid, boarding_ord: mid, status: 'ABORDADO' });
  const man = (await api('GET', `/api/driver/trips/${trip.id}/manifest`, { token: drv })).data;
  assert.ok(man.tickets.some((t) => t.boarded_at_stop === man0.trip.stops[1].city), 'el manifiesto muestra «Subió en»');
  const html = await api('GET', `/api/manifest/${trip.id}`, { token: drv }); assert.match(html.data, /Subió en/);
});

test('datos sensibles: auditoría y respuestas sin fecha de nacimiento ni carné en claro (HU-45)', async () => {
  const off = await login('oficina.costaazul@rutaec.test');
  const date = util.addDays(util.today(), 7), t = (await api('GET', `/api/office/trips?date=${date}`, { token: off })).data[0];
  const seat = (await api('GET', `/api/office/trips/${t.id}/seats?from=0&to=${t.stops.length - 1}`, { token: off })).data.seats.find((s) => s.status === 'libre');
  const ced = util.makeCedula('171717171');
  const pax = { seatId: seat.id, cedula: ced, nombres: 'Dato', apellidos: 'Sensible', birth_date: '1988-07-14', conadis_number: '1799887766', conadis_declared: true };
  await api('POST', '/api/office/cash/open', { token: off, body: { opening_cents: 0 } });
  const sale = await api('POST', '/api/office/sale', { token: off, body: { tripId: t.id, from: 0, to: t.stops.length - 1, method: 'EFECTIVO', passengers: [pax] } });
  assert.equal(sale.status, 201, JSON.stringify(sale.data)); assert.equal(sale.data.tickets[0].category, 'DISCAPACIDAD');
  assert.doesNotMatch(JSON.stringify(sale.data), /1988-07-14|1799887766/, 'la respuesta de la venta no trae los datos');
  const look = (await api('GET', `/api/office/passenger?cedula=${ced}`, { token: off })).data;
  assert.equal(look.birth_date, undefined); assert.equal(look.conadis_masked, '******7766');
  const { audit, redact } = require('../server/lib/notify');
  audit({ user: null, ip: '127.0.0.1' }, 'PRUEBA_LOPDP', 'passengers', 1, null, { cedula: ced, birth_date: '1988-07-14', conadis_number: '1799887766', password: 'x' });
  const all = db.prepare('SELECT before, after FROM audit_logs').all().map((r) => `${r.before} ${r.after}`).join(' ');
  for (const secret of ['1988-07-14', '1799887766', ced]) assert.ok(!all.includes(secret), `la auditoría no contiene ${secret} en claro`);
  assert.equal(redact({ a: { cedula: '1712345678' } }).a.cedula, '******5678');
});

test('buses del grupo: se asignan desde el grupo y ninguno queda sin grupo (HU-51)', async () => {
  const g = await login('gerente.andina@rutaec.test');
  const buses = (await api('GET', '/api/coop/buses', { token: g })).data, [b1, b2] = buses;
  const ng = await api('POST', '/api/coop/bus-groups', { token: g, body: { name: 'Grupo de prueba HU-51' } }); assert.equal(ng.status, 201);
  const put = await api('PUT', `/api/coop/bus-groups/${ng.data.id}/buses`, { token: g, body: { bus_ids: [b1.id, b2.id] } }); assert.equal(put.status, 200);
  const grp = (await api('GET', '/api/coop/bus-groups', { token: g })).data.find((x) => x.id === ng.data.id);
  assert.deepEqual([...grp.bus_ids].sort(), [b1.id, b2.id].sort());
  const quitar = await api('PUT', `/api/coop/bus-groups/${ng.data.id}/buses`, { token: g, body: { bus_ids: [b1.id] } });
  assert.equal(quitar.status, 400); assert.match(quitar.data.error, /asígnalo a otro grupo/);
  const ajeno = (await api('GET', '/api/coop/buses', { token: await login('gerente.costaazul@rutaec.test') })).data[0];
  assert.equal((await api('PUT', `/api/coop/bus-groups/${ng.data.id}/buses`, { token: g, body: { bus_ids: [b1.id, b2.id, ajeno.id] } })).status, 404);
});

test('un solo rol Bus: el acompañante también inicia y finaliza el viaje (HU-51)', async () => {
  const row = db.prepare("SELECT t.id, u.email FROM trips t JOIN users u ON u.id=t.assistant_id WHERE t.date=? AND t.status='PROGRAMADO' ORDER BY t.id LIMIT 1").get(util.today());
  assert.ok(row, 'hay un viaje de hoy con acompañante');
  const tok = await login(row.email);
  assert.equal((await api('POST', `/api/driver/trips/${row.id}/start`, { token: tok })).status, 200);
  assert.equal((await api('POST', `/api/driver/trips/${row.id}/finish`, { token: tok })).status, 200);
});

test('cualquier origen y destino tiene al menos un viaje mañana (HU-51)', async () => {
  const cat = (await api('GET', '/api/catalog')).data, date = util.addDays(util.today(), 1), sin = [];
  for (const a of cat.cities) for (const b of cat.cities) {
    if (a.id === b.id) continue;
    const r = await api('GET', `/api/search?origin=${a.id}&dest=${b.id}&date=${date}&pax=1`);
    if (r.status !== 200 || !r.data.length) sin.push(`${a.name} → ${b.name}`);
  }
  assert.deepEqual(sin, [], 'parejas sin viaje');
});

test('anular: solo antes de la salida y la devolución en efectivo sale de la caja (HU-51)', async () => {
  db.prepare("INSERT INTO users(email,nombres,apellidos,password_hash,role,perm_void) VALUES('caja.devol@rutaec.test','Caja','Devol',?,'OFFICE',1)").run(require('bcryptjs').hashSync('Demo1234!', 4));
  const off = await login('caja.devol@rutaec.test');
  assert.equal((await api('POST', '/api/office/cash/open', { token: off, body: { opening_cents: 0 } })).status, 201);
  const t = (await api('GET', `/api/office/trips?date=${util.addDays(util.today(), 4)}`, { token: off })).data[0];
  const seat = (await api('GET', `/api/office/trips/${t.id}/seats?from=0&to=${t.stops.length - 1}`, { token: off })).data.seats.find((s) => s.status === 'libre');
  const sale = await api('POST', '/api/office/sale', { token: off, body: { tripId: t.id, from: 0, to: t.stops.length - 1, method: 'EFECTIVO', passengers: [{ seatId: seat.id, cedula: util.makeCedula('172020202'), nombres: 'Devo', apellidos: 'Lución' }] } });
  assert.equal(sale.status, 201, JSON.stringify(sale.data));
  const v = await api('POST', `/api/office/tickets/${sale.data.tickets[0].id}/void`, { token: off, body: { reason: 'Desistió' } });
  assert.equal(v.status, 200); assert.equal(v.data.refund_cents, sale.data.total_cents);
  const cur = (await api('GET', '/api/office/cash/current', { token: off })).data;
  assert.equal(cur.totals.expected_cents, 0, 'lo cobrado y lo devuelto se compensan');
  const viejo = db.prepare("SELECT t.id FROM tickets t JOIN trips tr ON tr.id=t.trip_id WHERE tr.date < ? AND t.status='VALIDO' LIMIT 1").get(util.today());
  const tarde = await api('POST', `/api/office/tickets/${viejo.id}/void`, { token: off, body: { reason: 'Tarde' } });
  assert.equal(tarde.status, 409); assert.equal(tarde.data.code, 'DEPARTED');
});

test('un comprobante sin validar antes de la salida no retiene asientos ni se aprueba (HU-51)', async () => {
  const core = require('../server/lib/core');
  const tk = db.prepare("SELECT t.id, t.order_id FROM tickets t JOIN trips tr ON tr.id=t.trip_id JOIN orders o ON o.id=t.order_id WHERE tr.date < ? AND o.status='PAGADO' AND o.channel='WEB' LIMIT 1").get(util.today());
  db.prepare("UPDATE orders SET status='EN_REVISION' WHERE id=?").run(tk.order_id);
  db.prepare("UPDATE tickets SET status='RESERVADO' WHERE order_id=?").run(tk.order_id);
  const pid = db.prepare("INSERT INTO payments(order_id,method,amount_cents,status,created_at) VALUES(?, 'TRANSFERENCIA', 999999, 'EN_REVISION', ?)").run(tk.order_id, util.nowLocal()).lastInsertRowid;
  const off = await login('oficina.andina@rutaec.test');
  const ap = await api('POST', `/api/office/payments/${pid}/approve`, { token: off });
  assert.equal(ap.status, 409); assert.equal(ap.data.code, 'DEPARTED');
  core.expireOrders();
  assert.equal(db.prepare('SELECT status FROM orders WHERE id=?').get(tk.order_id).status, 'EXPIRADO');
  assert.equal(db.prepare('SELECT status FROM payments WHERE id=?').get(pid).status, 'RECHAZADO');
});

test('escaneo sin conexión: el más antiguo gana la hora de abordaje (HU-51)', async () => {
  const row = db.prepare("SELECT t.id trip, u.email, k.public_id || k.qr_tag code FROM trips t JOIN users u ON u.id=t.driver_id JOIN tickets k ON k.trip_id=t.id WHERE t.date=? AND t.status='PROGRAMADO' AND k.status='VALIDO' ORDER BY t.id DESC LIMIT 1").get(util.addDays(util.today(), 0));
  const tok = await login(row.email);
  assert.equal((await api('POST', '/api/driver/scan', { token: tok, body: { tripId: row.trip, code: row.code } })).data.result, 'VALIDO');
  const antes = util.addMinutes(util.nowLocal(), -10);
  const b = await api('POST', '/api/driver/scans/batch', { token: tok, body: { scans: [{ tripId: row.trip, code: row.code, scannedAt: antes, local_id: 'x1' }] } });
  assert.equal(b.data.results[0].result, 'VALIDO');
  assert.equal(db.prepare('SELECT boarded_at FROM tickets WHERE public_id=?').get(row.code.slice(0, 26)).boarded_at, antes);
});

test('viajes: el chofer es de la cooperativa y distinto del acompañante; frecuencias con boletos no cambian sus paradas (HU-51)', async () => {
  const g = await login('gerente.andina@rutaec.test');
  const trip = db.prepare("SELECT t.id FROM trips t JOIN frequencies f ON f.id=t.frequency_id JOIN cooperatives c ON c.id=f.coop_id WHERE c.short_name='Andina Express' AND t.date > ? LIMIT 1").get(util.today());
  const ajeno = db.prepare("SELECT u.id FROM users u JOIN cooperatives c ON c.id=u.coop_id WHERE u.role='BUS' AND c.short_name='Costa Azul' LIMIT 1").get();
  const propio = db.prepare("SELECT u.id FROM users u JOIN cooperatives c ON c.id=u.coop_id WHERE u.role='BUS' AND c.short_name='Andina Express' LIMIT 1").get();
  assert.equal((await api('PUT', `/api/coop/trips/${trip.id}`, { token: g, body: { driver_id: ajeno.id } })).status, 400);
  assert.equal((await api('PUT', `/api/coop/trips/${trip.id}`, { token: g, body: { driver_id: propio.id, assistant_id: propio.id } })).status, 400);
  const f = (await api('GET', '/api/coop/frequencies', { token: g })).data.find((x) => x.stops && x.stops.length > 2);
  const stops = f.stops.map((s) => ({ ...s })); stops[1].minutes += 10;
  const r = await api('PUT', `/api/coop/frequencies/${f.id}`, { token: g, body: { ...f, stops } });
  assert.equal(r.status, 409); assert.equal(r.data.code, 'FREQ_HAS_TICKETS');
});

test('cuentas y pasajeros: cédula única, nombres registrados intactos y descuento en la venta en ruta (HU-51)', async () => {
  const ced = util.makeCedula('171515151');
  const r1 = await api('POST', '/api/auth/register', { body: { email: 'unica1@ejemplo.com', password: 'Clave1234', cedula: ced, nombres: 'Uno', apellidos: 'Único', phone: '0991111111', accept: true } });
  assert.equal(r1.status, 201, JSON.stringify(r1.data));
  const r2 = await api('POST', '/api/auth/register', { body: { email: 'unica2@ejemplo.com', password: 'Clave1234', cedula: ced, nombres: 'Dos', apellidos: 'Otro', phone: '0992222222', accept: true } });
  assert.equal(r2.status, 409);
  const core = require('../server/lib/core');
  const pax = db.prepare('SELECT * FROM passengers LIMIT 1').get();
  core.upsertPassenger({ cedula: pax.cedula, nombres: 'Suplantado', apellidos: 'Nombre', category: 'ADULTO' });
  assert.equal(db.prepare('SELECT nombres FROM passengers WHERE id=?').get(pax.id).nombres, pax.nombres);
  const t = db.prepare("SELECT t.id, u.email FROM trips t JOIN users u ON u.id=t.driver_id WHERE t.date=? AND t.status='PROGRAMADO' ORDER BY t.id LIMIT 1").get(util.addDays(util.today(), 0));
  db.prepare("UPDATE trips SET status='EN_RUTA', started_at=depart_at WHERE id=?").run(t.id);
  const tok = await login(t.email), trip = core.getTrip(t.id), last = trip.stops[trip.stops.length - 1].ord;
  const free = (await api('GET', `/api/driver/trips/${t.id}/free-seats?from=0&to=${last}`, { token: tok })).data.seats.find((s) => s.status === 'libre');
  const sale = await api('POST', '/api/driver/sale', { token: tok, body: { tripId: t.id, boarding_ord: 0, to: last, passengers: [{ seatId: free.id, cedula: util.makeCedula('170606060'), nombres: 'Rosa', apellidos: 'Mayor', birth_date: '1950-01-01', price_cents: 1000 }] } });
  assert.equal(sale.status, 201, JSON.stringify(sale.data));
  assert.equal(sale.data.tickets[0].category, 'TERCERA_EDAD'); assert.equal(sale.data.tickets[0].total_cents, 500);
});

test('validaciones de datos en toda la app (HU-51)', async () => {
  const reg = (extra) => api('POST', '/api/auth/register', { body: { email: `v${Math.random()}@ejemplo.com`, password: 'Clave1234', cedula: util.makeCedula('17' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0')), nombres: 'Valeria', apellidos: 'Prueba', accept: true, ...extra } });
  assert.equal((await reg({ phone: '022345678' })).status, 400, 'teléfono fijo');
  assert.equal((await reg({ phone: '099123' })).status, 400, 'celular incompleto');
  assert.equal((await reg({ nombres: 'Val3ria' })).status, 400, 'nombre con números');
  const g = await login('gerente.costaazul@rutaec.test');
  assert.equal((await api('PUT', '/api/coop/profile', { token: g, body: { whatsapp: '593991234567' } })).status, 400);
  assert.equal((await api('PUT', '/api/coop/profile', { token: g, body: { facebook: 'facebook' } })).status, 400);
  assert.equal((await api('PUT', '/api/coop/profile', { token: g, body: { whatsapp: '0991234567', facebook: 'https://facebook.com/costaazul' } })).status, 200);
  assert.equal((await api('POST', '/api/coop/bank-accounts', { token: g, body: { bank: 'Banco X', type: 'Ahorros', number: 'ABC-123', holder: 'Costa Azul' } })).status, 400);
  assert.equal((await api('POST', '/api/coop/bank-accounts', { token: g, body: { bank: 'Banco X', type: 'Ahorros', number: '123456789', holder: 'Costa Azul', holder_id: '123' } })).status, 400);
  const grp = (await api('GET', '/api/coop/bus-groups', { token: g })).data[0];
  assert.equal((await api('POST', '/api/coop/buses', { token: g, body: { number: '77', plate: 'MBA-7777', group_id: grp.id, chassis_brand: 'Hino', body_brand: 'Varma', year: 1980 } })).status, 400);
  assert.equal((await api('POST', '/api/coop/users', { token: g, body: { nombres: 'Pedro', apellidos: 'Lema', email: 'lic.mala@t.ec', role: 'BUS', license: 'E12345' } })).status, 400);
  const adm = await login('admin@rutaec.test');
  assert.equal((await api('PUT', '/api/admin/settings', { token: adm, body: { support_phone: '+593 3 245 0000' } })).status, 400);
});

test('rutas destacadas: compras de espacios con vigencia (HU-51)', async () => {
  const sa = await login('admin@rutaec.test'), g = await login('gerente.sierraverde@rutaec.test');
  const cid = db.prepare("SELECT coop_id FROM users WHERE email='gerente.sierraverde@rutaec.test'").get().coop_id;
  const hoy = util.today();
  assert.equal((await api('POST', `/api/admin/cooperatives/${cid}/featured-purchases`, { token: sa, body: { slots: 21, amount_cents: 1, starts_on: hoy, ends_on: hoy } })).status, 400);
  assert.equal((await api('POST', `/api/admin/cooperatives/${cid}/featured-purchases`, { token: sa, body: { slots: 1, amount_cents: 1, starts_on: hoy, ends_on: util.addDays(hoy, -1) } })).status, 400);
  const r = await api('POST', `/api/admin/cooperatives/${cid}/featured-purchases`, { token: sa, body: { slots: 1, amount_cents: 2500, starts_on: hoy, ends_on: util.addDays(hoy, 10), note: 'Prueba' } });
  assert.equal(r.status, 201); assert.equal(r.data[0].state, 'VIGENTE');
  const f = (await api('GET', '/api/coop/frequencies', { token: g })).data.find((x) => x.active);
  assert.equal((await api('POST', '/api/coop/featured-routes', { token: g, body: { frequency_id: f.id } })).status, 201);
  db.prepare('UPDATE featured_purchases SET starts_on=?, ends_on=? WHERE id=?').run(util.addDays(hoy, -20), util.addDays(hoy, -1), r.data[0].id); // la compra venció
  const st = (await api('GET', '/api/coop/featured-routes', { token: g })).data;
  assert.equal(st.limit, 0); assert.equal(st.used, 0, 'al vencer la compra, la ruta deja de estar destacada');
});
