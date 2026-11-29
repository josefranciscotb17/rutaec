const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const { db } = require('../db');
const S = require('../lib/settings');
const core = require('../lib/core');
const { nowLocal, diffMinutes, httpError, hhmm } = require('../lib/util');
const { hmac } = require('../lib/auth');

const verifyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

router.get('/config', (req, res) => res.json({ ...S.publicConfig(), demo: process.env.DEMO_MODE !== 'false' }));

router.get('/catalog', (req, res) => {
  res.json({
    cities: db.prepare(`SELECT ci.id, ci.name, p.name AS province FROM cities ci JOIN provinces p ON p.id=ci.province_id WHERE EXISTS (SELECT 1 FROM terminals t WHERE t.city_id=ci.id) ORDER BY ci.name`).all(),
    coops: db.prepare('SELECT id,name,short_name,color,logo FROM cooperatives WHERE active=1 ORDER BY name').all(),
    chassis: db.prepare("SELECT DISTINCT chassis_brand v FROM buses WHERE chassis_brand IS NOT NULL ORDER BY 1").all().map(r => r.v),
    bodies: db.prepare("SELECT DISTINCT body_brand v FROM buses WHERE body_brand IS NOT NULL ORDER BY 1").all().map(r => r.v),
    seat_types: db.prepare('SELECT DISTINCT name FROM seat_types ORDER BY name').all().map(r => r.name),
    // Rutas destacadas (HU-40): frecuencias activas de cooperativas activas, en el orden en que se destacaron
    featured: db.prepare(`SELECT fr.frequency_id, f.depart_time, c.id AS coop_id, c.short_name AS coop, c.name AS coop_name, c.color, c.logo,
        co.id AS origin_id, co.name AS origin, cd.id AS dest_id, cd.name AS dest
      FROM featured_routes fr JOIN frequencies f ON f.id=fr.frequency_id JOIN cooperatives c ON c.id=fr.coop_id
      JOIN terminals tox ON tox.id=f.origin_terminal_id JOIN cities co ON co.id=tox.city_id JOIN terminals tdx ON tdx.id=f.dest_terminal_id JOIN cities cd ON cd.id=tdx.city_id
      WHERE f.active=1 AND c.active=1 ORDER BY fr.created_at, fr.frequency_id`).all(),
  });
});

/** Búsqueda de viajes: origen/destino por ciudad (incluye paradas intermedias) */
router.get('/search', (req, res) => {
  core.expireOrders();
  const { origin, dest, date, coop, seat_type, chassis, body, kind, from_time, to_time, sort, pax } = req.query;
  if (!origin || !dest || !date) throw httpError(400, 'Indica origen, destino y fecha');
  if (origin === dest) throw httpError(400, 'El origen y el destino deben ser distintos');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw httpError(400, 'Fecha inválida');
  const cfg = S.all(), now = nowLocal(), need = Math.max(1, +pax || 1);
  const conds = ['t.date=?', "t.status IN ('PROGRAMADO','ABORDANDO')", 'f.active=1'], params = [date];
  if (coop) { conds.push('f.coop_id=?'); params.push(+coop); }
  if (chassis) { conds.push('b.chassis_brand=?'); params.push(chassis); }
  if (body) { conds.push('b.body_brand=?'); params.push(body); }
  if (kind === 'DIRECTA' || kind === 'CON_PARADAS') { conds.push('f.kind=?'); params.push(kind); }
  const trips = db.prepare(`SELECT t.id FROM trips t JOIN frequencies f ON f.id=t.frequency_id JOIN buses b ON b.id=t.bus_id WHERE ${conds.join(' AND ')}`).all(...params);
  const out = [];
  for (const { id } of trips) {
    const t = core.getTrip(id);
    const a = t.stops.find(s => String(s.city_id) === String(origin)), b = t.stops.find(s => String(s.city_id) === String(dest));
    if (!a || !b || b.ord <= a.ord) continue;
    const dep = core.departAtStop(t, a.ord), arr = core.departAtStop(t, b.ord);
    if (diffMinutes(dep, now) < cfg.online_cutoff_minutes) continue;
    const h = hhmm(dep);
    if (from_time && h < from_time) continue;
    if (to_time && h > to_time) continue;
    const base = core.fareFor(t.frequency_id, a.ord, b.ord); if (base == null) continue;
    const sm = core.seatMap(id, a.ord, b.ord);
    const free = sm.seats.filter(s => s.status === 'libre');
    const types = {};
    for (const s of sm.seats.filter(s => s.sellable)) { const k = s.type; types[k] ||= { name: k, price_cents: s.price_cents, free: 0, total: 0 }; types[k].total++; if (s.status === 'libre') types[k].free++; }
    if (seat_type && !(types[seat_type] && types[seat_type].free >= need)) continue;
    out.push({ soldout: free.length < need, ...card(t, a, b, dep, arr, base, sm, free, Object.values(types)) });
  }
  const key = sort === 'price' ? (x) => x.price_from_cents : sort === 'duration' ? (x) => x.duration_min : (x) => x.depart_at;
  out.sort((x, y) => key(x) > key(y) ? 1 : key(x) < key(y) ? -1 : 0);
  res.json(out);
});
function card(t, a, b, dep, arr, base, sm, free, types = []) {
  const prices = sm.seats.filter(s => s.sellable && s.price_cents != null).map(s => s.price_cents);
  const rating = db.prepare('SELECT ROUND(AVG(r.stars),1) avg, COUNT(*) n FROM ratings r JOIN trips tt ON tt.id=r.trip_id JOIN frequencies ff ON ff.id=tt.frequency_id WHERE ff.coop_id=?').get(t.coop_id);
  return {
    trip_id: t.id, coop_id: t.coop_id, coop_name: t.coop_name, coop_color: t.coop_color, coop_color2: t.coop_color2, coop_logo: t.coop_logo, bus_number: t.bus_number, plate: t.plate, kind: t.kind, from_ord: a.ord, to_ord: b.ord,
    origin: a.city, origin_terminal: a.terminal, dest: b.city, dest_terminal: b.terminal, depart_at: dep, arrive_at: arr, duration_min: diffMinutes(arr, dep),
    price_from_cents: prices.length ? Math.min(...prices) : base, free_seats: free.length, capacity: t.capacity, seat_types: types, chassis_brand: t.chassis_brand, body_brand: t.body_brand,
    amenities: JSON.parse(t.amenities || '[]'), photo: t.photo, rating: rating && rating.n ? rating : null, platform: t.platform,
  };
}
router.get('/trips/:id', (req, res) => {
  const t = core.getTrip(+req.params.id); if (!t) throw httpError(404, 'Viaje no encontrado');
  t.amenities = JSON.parse(t.amenities || '[]');
  t.photos = db.prepare('SELECT url FROM bus_photos WHERE bus_id=? ORDER BY ord,id').all(t.bus_id).map((p) => p.url); // galería (HU-38)
  if (!t.photos.length && t.photo) t.photos = [t.photo];
  const { driver_id, assistant_id, ...pub } = t;
  res.json(pub);
});
router.get('/trips/:id/seats', (req, res) => {
  const m = core.seatMap(+req.params.id, +req.query.from, +req.query.to, +req.query.order || 0);
  res.json({ seats: m.seats, floors: m.trip.floors, bathroom: !!m.trip.has_bathroom });
});

/** Cotización (HU-41): el servidor es la única autoridad de precio. No crea nada. */
router.post('/quote', (req, res) => {
  const b = req.body || {}, t = core.getTrip(+b.tripId); if (!t) throw httpError(404, 'Viaje no encontrado');
  const a = +b.from, z = +b.to; if (!(z > a) || !core.stopAt(t, a) || !core.stopAt(t, z)) throw httpError(400, 'Tramo inválido');
  const base = core.fareFor(t.frequency_id, a, z); if (base == null) throw httpError(400, 'No hay tarifa definida para ese tramo');
  const sp = core.seasonPct(t.coop_id, t.date);
  const seats = (Array.isArray(b.seats) ? b.seats : []).map((s) => {
    const seat = db.prepare('SELECT s.id, s.label, st.factor_pct FROM bus_seats s JOIN seat_types st ON st.id=s.seat_type_id WHERE s.id=? AND s.bus_id=?').get(+s.seatId, t.bus_id);
    if (!seat) throw httpError(400, 'Asiento inválido');
    const category = core.resolveCategory(s, t.date), pr = core.priceTicket({ base, factorPct: seat.factor_pct, seasonPct: sp, category });
    return { seatId: seat.id, label: seat.label, category, base_cents: pr.base, discount_cents: pr.discount, fee_cents: pr.fee, total_cents: pr.total };
  });
  res.json({ seats, total_cents: seats.reduce((s, x) => s + x.total_cents, 0) });
});

/** Verificación pública del QR (lo que abre la cámara de un celular) */
function verify(code) {
  const pub = String(code || '').slice(0, 26), tag = String(code || '').slice(26);
  const t = db.prepare('SELECT id FROM tickets WHERE public_id=?').get(pub);
  if (!t || hmac(pub, 8) !== tag) return { valid: false, reason: 'Código no reconocido' };
  const f = core.ticketFull(t.id);
  const ok = ['VALIDO', 'ABORDADO'].includes(f.status);
  return { valid: ok, status: f.status, reason: ok ? null : 'Boleto ' + f.status.toLowerCase(), coop: f.coop.name, route: `${f.from.city} - ${f.to.city}`, depart_at: f.depart_at_stop, seat: f.seat_label, number: f.number };
}
router.get('/verify/:code', verifyLimiter, (req, res) => res.json(verify(req.params.code)));
module.exports = router; module.exports.verify = verify;
