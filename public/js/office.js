/* Oficinista: panel, punto de venta, validación de pagos, órdenes, caja y salidas */
'use strict';
const OFF = ['OFFICE', 'COOP_ADMIN'];
/* Ventanilla global (HU-48): el oficinista ve todas las cooperativas y puede filtrar por una */
const isGlobal = () => App.user.role === 'OFFICE';
const coopChip = (t) => (t.coop_name ? html`<span class="chip" style="background:${t.coop_color || 'var(--primary)'};color:#fff">${t.coop_name}</span>` : '');
async function coopFilter(cur, act) {
  if (!isGlobal()) return '';
  const coops = (await api('/catalog')).coops;
  return html`<select style="width:auto" data-change="${act}" aria-label="Cooperativa"><option value="">Todas las cooperativas</option>${opts(coops, cur, (c) => c.id, (c) => c.short_name || c.name)}</select>`;
}
const coopQ = (c) => (c ? '&coop_id=' + c : '');

route('/office', async () => {
  const d = await api('/office/dashboard'), trips = await api('/office/trips');
  paint(view(), html`<div class="row spread"><h1>Panel de oficina</h1><div class="row"><a class="btn acc lg" href="#/office/sell">🎟️ Vender boletos</a></div></div>
    <div class="grid g4 mb"><div class="card kpi"><span>Ventas de hoy</span><b>${money(d.sales_today.v)}</b><span>${d.sales_today.n} órdenes</span></div>
    <a class="card kpi" href="#/office/payments" style="color:inherit"><span>Pagos por validar</span><b style="${d.pending_payments ? 'color:var(--err)' : ''}">${d.pending_payments}</b><span>transferencias / depósitos</span></a>
    <a class="card kpi" href="#/office/orders?status=RESERVADO" style="color:inherit"><span>Reservas para cobrar</span><b>${d.cash_reservations}</b><span>pago en efectivo</span></a>
    <a class="card kpi" href="#/office/cash" style="color:inherit"><span>Caja</span><b>${d.session ? 'Abierta' : 'Cerrada'}</b><span>${d.session ? 'desde ' + ftime(d.session.opened_at) : 'Ábrela para cobrar en efectivo'}</span></a></div>
    <div class="card"><h2>Salidas de hoy</h2>${tripsTable(trips)}</div>`);
}, OFF);
function tripsTable(trips) {
  if (!trips.length) return empty('No hay salidas programadas para esta fecha.', '🚌');
  return tbl(['Hora', 'Cooperativa', 'Ruta', 'Bus', 'Ocupación', 'Estado', ''], trips.map((t) => html`<tr><td><b>${ftime(t.depart_at)}</b></td><td>${coopChip(t)}</td><td>${t.origin} → ${t.dest} ${t.kind === 'CON_PARADAS' ? html`<span class="chip info">paradas</span>` : ''}</td><td>${t.bus_number} · ${t.plate}</td><td>${t.sold}/${t.capacity}</td><td>${chip(t.status)}</td>
    <td class="right nowrap"><a class="btn sm" href="#/office/sell?trip=${t.id}">Vender</a> <button class="btn sm sec" data-act="manifest" data-id="${t.id}">Manifiesto</button></td></tr>`));
}
App.A.manifest = (el) => openPrint(`/manifest/${el.dataset.id}`);
route('/office/trips', async (p, q) => {
  const date = q.date || todayStr(), coop = q.coop || '', trips = await api('/office/trips?date=' + date + coopQ(coop));
  paint(view(), html`<div class="row spread"><h1>Salidas y manifiestos</h1><div class="row">${await coopFilter(coop, 'tripsCoop')}<input type="date" value="${date}" style="width:auto" data-change="tripsDate" id="tripsDate"></div></div><div class="card">${tripsTable(trips)}</div>`);
}, OFF);
App.A.tripsDate = (el) => go('/office/trips?date=' + el.value + (parseHash().q.coop ? '&coop=' + parseHash().q.coop : ''));
App.A.tripsCoop = (el) => go('/office/trips?date=' + $('#tripsDate').value + (el.value ? '&coop=' + el.value : ''));

/* ---------- Punto de venta ---------- */
let POS = null;
route('/office/sell', async (p, q) => {
  POS = { date: q.date || todayStr(), coop: q.coop || '', trips: [], trip: null, from: 0, to: 0, seats: new Map(), all: [], session: await api('/office/cash/current'), done: null };
  if (q.trip) { await posLoadTrips(); const t = POS.trips.find((x) => String(x.id) === q.trip); if (t) await posPick(t.id); } else await posLoadTrips();
  posDraw();
}, OFF);
async function posLoadTrips() { POS.trips = await api('/office/trips?date=' + POS.date + coopQ(POS.coop)); POS.filter = await coopFilter(POS.coop, 'posCoop'); }
function posDraw() {
  paint(view(), html`<div class="row spread mb"><h1>Venta de boletos</h1><div class="row">${POS.filter || ''}<span class="chip ${POS.session ? 'ok' : 'warn'}">${POS.session ? 'Caja abierta' : 'Caja cerrada'}</span><input type="date" value="${POS.date}" style="width:auto" data-change="posDate"></div></div>
    <div class="card mb"><div class="row" style="overflow-x:auto;flex-wrap:nowrap">${POS.trips.length ? POS.trips.map((t) => html`<button class="btn ${POS.trip && POS.trip.id === t.id ? '' : 'sec'}" style="flex:none;flex-direction:column;align-items:flex-start;line-height:1.2" data-act="posTrip" data-id="${t.id}"><b>${ftime(t.depart_at)}</b><span class="small">${t.coop_name || ''}</span><span class="small">${t.origin}→${t.dest}</span><span class="small">${t.sold}/${t.capacity}</span></button>`) : html`<span class="muted">Sin salidas para esta fecha.</span>`}</div></div>
    <div id="posBody">${POS.trip ? '' : html`<div class="card">${empty('Selecciona una salida para vender.', '🎟️')}</div>`}</div>`);
  if (POS.trip) posBody();
}
App.A.posCoop = async (el) => { POS.coop = el.value; POS.trip = null; POS.seats.clear(); await posLoadTrips(); posDraw(); };
App.A.posDate = async (el) => { POS.date = el.value; POS.trip = null; POS.seats.clear(); await posLoadTrips(); posDraw(); };
App.A.posTrip = async (el) => { await posPick(+el.dataset.id); posDraw(); };
async function posPick(id) { POS.trip = POS.trips.find((t) => t.id === id); POS.from = 0; POS.to = POS.trip.stops.length - 1; POS.seats.clear(); await posSeats(); }
async function posSeats() { const r = await api(`/office/trips/${POS.trip.id}/seats?from=${POS.from}&to=${POS.to}`); POS.all = r.seats; POS.bath = r.bathroom; for (const id of [...POS.seats.keys()]) { const s = POS.all.find((x) => x.id === id); if (!s || s.status !== 'libre') POS.seats.delete(id); else POS.seats.set(id, s); } }
function posBody() {
  const t = POS.trip, list = [...POS.seats.values()];
  paint($('#posBody'), html`<div class="grid" style="grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);align-items:start" id="posGrid">
    <div class="card center"><div class="row spread" style="text-align:left"><div><b>${t.origin} → ${t.dest}</b> ${coopChip(t)}<div class="small muted">Bus ${t.bus_number} · ${t.plate} · ${chip(t.status)}</div></div></div>
      <div class="frm mt" style="text-align:left"><div><label>Sube en</label><select data-change="posFrom">${t.stops.slice(0, -1).map((s) => html`<option value="${s.ord}" ${s.ord === POS.from ? raw('selected') : ''}>${s.city} · ${ftime(addMin(t.depart_at, s.minutes))}</option>`)}</select></div>
      <div><label>Baja en</label><select data-change="posTo">${t.stops.filter((s) => s.ord > POS.from).map((s) => html`<option value="${s.ord}" ${s.ord === POS.to ? raw('selected') : ''}>${s.city}</option>`)}</select></div></div>
      <div class="mt" id="posSeats">${seatMapHtml(POS.all, new Set(POS.seats.keys()), POS.bath)}</div></div>
    <div class="card" id="posForm"></div></div>`);
  if (window.innerWidth < 900) $('#posGrid').style.gridTemplateColumns = '1fr';
  posForm();
}
App.A.posFrom = async (el) => { POS.from = +el.value; if (POS.to <= POS.from) POS.to = POS.trip.stops.length - 1; POS.seats.clear(); await posSeats(); posBody(); };
App.A.posTo = async (el) => { POS.to = +el.value; POS.seats.clear(); await posSeats(); posBody(); };
App.A.seat = ((orig) => (el, e) => {
  if (POS && POS.trip && $('#posSeats')) { const id = +el.dataset.id, s = POS.all.find((x) => x.id === id); if (POS.seats.has(id)) POS.seats.delete(id); else { if (POS.seats.size >= App.cfg.max_seats) return toast(`Máximo ${App.cfg.max_seats} asientos`, 'err'); POS.seats.set(id, s); } el.classList.toggle('sel'); return posForm(); }
  if (DR && DR.sale && $('#drSeats')) return drSeat(el);
  return orig(el, e);
})(App.A.seat);
function posForm() {
  const list = [...POS.seats.values()], box = $('#posForm');
  if (!list.length) return paint(box, html`<h3>Pasajeros y cobro</h3><p class="muted">Toca los asientos libres del mapa.</p>`);
  paint(box, html`<form data-submit="posSell" id="posFrm"><h3>Pasajeros y cobro</h3>${list.map((s, i) => html`<div class="card flat" data-seat="${s.id}"><div class="row spread"><b>Asiento ${s.label}</b><span class="chip">${s.type}</span><span><span class="chip info" data-seat-cat="${s.id}"></span> <b class="est" data-seat-est="${s.id}">${money(s.price_cents)}</b></span></div>
    <div class="frm mt"><div><label>Cédula</label><input name="cedula_${s.id}" inputmode="numeric" maxlength="10" pattern="\\d{10}" required data-change="posLookup" data-sid="${s.id}"></div><div><label>Nombres</label><input name="nombres_${s.id}" required></div><div><label>Apellidos</label><input name="apellidos_${s.id}" required></div>
    ${paxCatFields(s.id, 'posCat')}<div><label>Correo (opcional)</label><input type="email" name="email_${s.id}"></div><div><label>Celular</label><input name="phone_${s.id}"></div></div></div>`)}
    <div class="row spread"><b>Total</b><b style="font-size:1.6rem" id="posTotal"></b></div>
    <div class="frm mt"><div><label>Forma de pago</label><select name="method" data-change="posMethod"><option value="EFECTIVO">Efectivo</option><option value="TRANSFERENCIA">Transferencia</option><option value="DEPOSITO">Depósito</option></select></div>
    <div id="cashBox"><label>Efectivo recibido</label><input name="received" type="number" step="0.01" min="0" data-input="posChange"><div class="small" id="posChange"></div></div>
    <div id="refBox" class="hide"><label>N.º de referencia de la transferencia o depósito</label><input name="reference"></div></div>
    ${POS.session ? '' : html`<div class="alert warn mt">Tu caja está cerrada. <a href="#/office/cash">Ábrela</a> para cobrar en efectivo.</div>`}
    <button class="btn ok lg block mt">Cobrar y emitir boletos</button></form>`);
  posTotal();
}
/** El precio mostrado es el que cobra el servidor (POST /api/quote, HU-41) */
async function posTotal() {
  const f = $('#posFrm'); if (!f) return; const o = formObj(f);
  try {
    const q = await api('/quote', { method: 'POST', body: { tripId: POS.trip.id, from: POS.from, to: POS.to, seats: [...POS.seats.keys()].map((id) => ({ seatId: id, ...paxCatData(o, id) })) }, quiet: true });
    for (const x of q.seats) { const e = $(`[data-seat-est="${x.seatId}"]`), c = $(`[data-seat-cat="${x.seatId}"]`); if (e) e.textContent = money(x.total_cents); if (c) c.textContent = CAT[x.category]; }
    POS.total = q.total_cents; $('#posTotal').textContent = money(q.total_cents); App.A.posChange();
  } catch (e) { /* datos incompletos: se recalcula al completarlos */ }
}
App.A.posCat = posTotal;
App.A.posMethod = (el) => { const cash = el.value === 'EFECTIVO'; $('#cashBox').classList.toggle('hide', !cash); $('#refBox').classList.toggle('hide', cash); $('#posFrm').reference.required = !cash; };
App.A.posChange = () => { const f = $('#posFrm'); if (!f || !f.received) return; const r = Math.round(parseFloat(f.received.value || 0) * 100), el = $('#posChange'); el.innerHTML = r ? (r >= POS.total ? `Cambio: <b>${money(r - POS.total)}</b>` : `<span style="color:var(--err)">Falta ${money(POS.total - r)}</span>`) : ''; };
App.A.posLookup = async (el) => { const id = el.dataset.sid; if (!/^\d{10}$/.test(el.value)) return; try { const p = await api('/office/passenger?cedula=' + el.value); if (p) { const f = $('#posFrm'); f['nombres_' + id].value = p.nombres; f['apellidos_' + id].value = p.apellidos; f['email_' + id].value = p.email || ''; f['phone_' + id].value = p.phone || ''; } } catch (e) { /* */ } };
App.A.posSell = async (f) => {
  const o = formObj(f), passengers = [...POS.seats.keys()].map((id) => ({ seatId: id, cedula: o['cedula_' + id], nombres: o['nombres_' + id], apellidos: o['apellidos_' + id], email: o['email_' + id], phone: o['phone_' + id], ...paxCatData(o, id) }));
  const body = { tripId: POS.trip.id, from: POS.from, to: POS.to, passengers, method: o.method, reference: o.reference };
  if (o.method === 'EFECTIVO') { if (!POS.session) return toast('Abre tu caja primero', 'err'); body.received_cents = o.received ? Math.round(parseFloat(o.received) * 100) : POS.total; if (body.received_cents < POS.total) return toast('El efectivo recibido es menor al total', 'err'); }
  await guard($('button', f), async () => {
    const r = await api('/office/sale', { method: 'POST', body });
    POS.seats.clear(); await posLoadTrips(); POS.trip = POS.trips.find((t) => t.id === POS.trip.id); await posSeats();
    saleDone(r);
  });
};
function saleDone(r) {
  modal('Venta registrada', html`<div class="center"><div style="font-size:3rem">✅</div><h2>${money(r.total_cents)}</h2><p>Orden <b>${r.code}</b> · ${r.tickets.length} boleto(s)</p>${r.change_cents ? html`<div class="alert warn" style="font-size:1.3rem">Cambio: <b>${money(r.change_cents)}</b></div>` : ''}
    <div class="row" style="justify-content:center"><button class="btn lg" data-act="prOrder" data-id="${r.id}">🖨️ Imprimir boletos</button><button class="btn sec" data-act="orderPdf" data-id="${r.id}">PDF A5</button><button class="btn ghost" data-act="closeModal">Nueva venta</button></div></div>`, { onclose: () => posDraw() });
  openPrint(`/orders/${r.id}/print`); // boletos en PDF A5 (HU-50)
}
App.A.prOrder = (el) => openPrint(`/orders/${el.dataset.id}/print`);
App.A.prTicket = (el) => openPrint(`/tickets/${el.dataset.id}/print`, `&reprint=${el.dataset.re || 0}`);

/* ---------- Validación de pagos ---------- */
route('/office/payments', async () => { await drawPayments(); every(drawPayments, 20000); }, OFF);
async function drawPayments() {
  const list = await api('/office/payments');
  if (!$('#view')) return;
  paint(view(), html`<div class="row spread"><h1>Pagos por validar</h1><span class="chip info">${list.length} pendientes</span></div>
    ${list.length ? list.map((p) => html`<div class="card"><div class="row spread" style="align-items:start"><div class="grow"><b>Orden ${p.order_code}</b> ${coopChip(p)} <span class="chip ${p.waiting_min > 15 ? 'err' : 'warn'}">espera ${p.waiting_min} min</span>
      <div class="small muted">${p.nombres ? p.nombres + ' ' + p.apellidos + ' · ' + p.email : ''}</div><div class="mt">${p.trip.origin} → ${p.trip.dest} · ${fdt(p.trip.depart_at)} · Bus ${p.trip.bus_number}</div>
      <div class="small mt">${p.tickets.map((t) => `${t.seat}: ${t.nombres} ${t.apellidos} (${t.cedula})`).join(' | ')}</div>
      <table class="mt" style="max-width:420px"><tr><td class="muted">Total de la orden</td><td class="right"><b>${money(p.total_cents)}</b></td></tr><tr><td class="muted">Monto del comprobante</td><td class="right"><b style="${p.amount_cents !== p.total_cents ? 'color:var(--err)' : ''}">${money(p.amount_cents)}</b></td></tr><tr><td class="muted">Banco / referencia</td><td class="right">${p.bank || '-'} · <span class="mono">${p.reference}</span></td></tr><tr><td class="muted">Fecha del pago</td><td class="right">${p.paid_date || '-'}</td></tr></table>
      <div class="small mt"><b>Cuentas de ${p.coop_name}:</b> ${p.bank_accounts.length ? p.bank_accounts.map((a) => `${a.bank} ${a.type} ${a.number} (${a.holder})`).join(' · ') : 'sin cuentas registradas'}</div></div>
      <div class="center">${/\.pdf$/i.test(p.proof_file) ? html`<button class="btn sec" data-act="viewProof" data-f="${p.proof_file}">Abrir PDF</button>` : html`<img data-src="/files/${p.proof_file}" alt="Comprobante" style="max-width:200px;max-height:220px;border-radius:10px;border:1px solid var(--line);cursor:zoom-in" data-act="viewProof" data-f="${p.proof_file}">`}<div class="small muted">toca para ampliar</div></div></div>
      <div class="row mt"><button class="btn ok" data-act="approve" data-id="${p.id}" data-coop="${p.coop_name}">✔ Aprobar y emitir</button><button class="btn err" data-act="reject" data-id="${p.id}">✖ Rechazar</button></div></div>`) : html`<div class="card">${empty('No hay comprobantes pendientes. ¡Todo al día!', '✅')}</div>`}`);
}
App.A.viewProof = async (el) => { const f = el.dataset.f; if (/\.pdf$/i.test(f)) return openFile('/files/' + f); modal('Comprobante', html`<img data-src="/files/${f}" style="max-width:100%">`, { wide: true }); };
App.A.approve = async (el) => { if (!(await confirmBox('Aprobar pago', `Verifica que el dinero ya esté en la cuenta de ${el.dataset.coop || 'la cooperativa'}. Se emitirán los boletos.`, 'Aprobar'))) return; await guard(el, async () => { await api(`/office/payments/${el.dataset.id}/approve`, { method: 'POST' }); toast('Pago aprobado y boletos emitidos', 'ok'); drawPayments(); }); };
App.A.reject = async (el) => { const r = await promptBox('Rechazar pago', 'Motivo (se enviará al cliente)', { area: true, okLabel: 'Rechazar' }); if (!r) return; await guard(el, async () => { await api(`/office/payments/${el.dataset.id}/reject`, { method: 'POST', body: { reason: r } }); toast('Pago rechazado', 'ok'); drawPayments(); }); };

/* ---------- Órdenes ---------- */
route('/office/orders', async (p, q) => {
  paint(view(), html`<h1>Órdenes y búsqueda</h1><div class="card mb"><form data-submit="ordSearch" class="row"><input name="q" class="grow" placeholder="Código de orden, cédula, nombre, correo, N.º de boleto o código QR…" value="${q.q || ''}"><select name="status" style="width:auto"><option value="">Todos</option>${['RESERVADO', 'EN_REVISION', 'PAGADO', 'EXPIRADO', 'CANCELADO'].map((s) => html`<option ${q.status === s ? raw('selected') : ''}>${s}</option>`)}</select><button class="btn">Buscar</button></form></div><div id="ordList">${loading()}</div>`);
  await ordList(q);
}, OFF);
App.A.ordSearch = (f) => { const o = formObj(f); go('/office/orders?' + new URLSearchParams(Object.fromEntries(Object.entries(o).filter(([, v]) => v)))); };
let ORD = [];
async function ordList(q) {
  ORD = await api('/office/orders?' + new URLSearchParams({ q: q.q || '', ...(q.status ? { status: q.status } : {}) }));
  paint($('#ordList'), ORD.length ? html`<div class="card">${tbl(['Código', 'Viaje', 'Pasajeros', 'Total', 'Estado', ''], ORD.map((o) => html`<tr><td class="mono">${o.code}</td><td>${o.trip.origin}→${o.trip.dest}<div class="small muted">${fdt(o.trip.depart_at)}</div></td><td class="small">${o.tickets.map((t) => `${t.seat_label} ${t.nombres.split(' ')[0]} ${t.apellidos.split(' ')[0]}`).join(', ')}</td><td>${money(o.total_cents)}</td><td>${chip(o.status)}</td>
      <td class="right nowrap">${o.status === 'RESERVADO' ? html`<button class="btn sm ok" data-act="collect" data-id="${o.id}">Cobrar</button> ` : ''}<button class="btn sm sec" data-act="ordView" data-id="${o.id}">Ver</button></td></tr>`))}</div>` : html`<div class="card">${empty('Sin resultados.', '🔍')}</div>`);
}
App.A.ordView = (el) => {
  const o = ORD.find((x) => String(x.id) === el.dataset.id);
  modal('Orden ' + o.code, html`<p>${chip(o.status)} · ${o.channel || ''} · ${money(o.total_cents)} · ${o.method || ''}</p><div class="muted small">${o.trip.origin} → ${o.trip.dest} · ${fdt(o.trip.depart_at)}</div>
    ${tbl(['Asiento', 'Pasajero', 'Cédula', 'Boleto', 'Estado', ''], o.tickets.map((t) => html`<tr><td>${t.seat_label}</td><td>${t.nombres} ${t.apellidos}</td><td>${t.cedula}</td><td class="mono small">${t.number || '-'}</td><td>${chip(t.status)}</td>
      <td class="nowrap">${['VALIDO', 'ABORDADO'].includes(t.status) ? html`<button class="btn sm" data-act="prTicket" data-id="${t.id}" data-re="1" title="Reimprimir (queda registrado)">🖨️</button> <button class="btn sm sec" data-act="tkPdf" data-id="${t.id}">PDF</button>` : ''} ${['VALIDO', 'RESERVADO'].includes(t.status) ? html`<button class="btn sm err" data-act="voidTk" data-id="${t.id}">Anular</button>` : ''}</td></tr>`))}
    ${o.status === 'PAGADO' ? html`<div class="row mt"><button class="btn" data-act="prOrder" data-id="${o.id}">🖨️ Imprimir todos</button><button class="btn sec" data-act="orderPdf" data-id="${o.id}">PDF de la orden</button></div>` : ''}`, { wide: true });
};
App.A.voidTk = async (el) => { const r = await promptBox('Anular boleto', 'Motivo de la anulación', { area: true, okLabel: 'Anular' }); if (!r) return; try { const x = await api(`/office/tickets/${el.dataset.id}/void`, { method: 'POST', body: { reason: r } }); toast(x.refund_cents ? `Boleto anulado. Devuelve ${money(x.refund_cents)} en efectivo: se descuenta de tu caja.` : 'Boleto anulado', 'ok'); closeModal(); ordList(parseHash().q); } catch (e) { toast(e.message, 'err'); } };
App.A.collect = async (el) => {
  const o = ORD.find((x) => String(x.id) === el.dataset.id);
  const v = await promptBox('Cobrar en efectivo ' + o.code, `Efectivo recibido (total ${money(o.total_cents)})`, { type: 'number', value: (o.total_cents / 100).toFixed(2), okLabel: 'Cobrar' }); if (!v) return;
  try { const r = await api(`/office/orders/${o.id}/collect`, { method: 'POST', body: { received_cents: Math.round(parseFloat(v) * 100) } }); await ordList(parseHash().q); saleDone(r); } catch (e) { toast(e.message, 'err'); if (e.code === 'CASH_CLOSED') go('/office/cash'); }
};

/* ---------- Caja ---------- */
route('/office/cash', async () => {
  const [cur, hist] = await Promise.all([api('/office/cash/current'), api('/office/cash/history')]);
  paint(view(), html`<h1>Caja</h1>${cur ? html`<div class="card"><div class="row spread"><h2>Caja abierta</h2><span class="chip ok">desde ${fdt(cur.opened_at)}</span></div>
    <div class="grid g3 mb"><div class="kpi"><span>Fondo inicial</span><b>${money(cur.opening_cents)}</b></div><div class="kpi"><span>Cobrado en efectivo</span><b>${money(cur.totals.cash_cents)}</b>${cur.totals.refunds && cur.totals.refunds.n ? html`<span>− ${money(cur.totals.refunds.amt)} devuelto (${cur.totals.refunds.n})</span>` : ''}</div><div class="kpi"><span>Efectivo esperado</span><b>${money(cur.totals.expected_cents)}</b></div></div>
    ${cur.totals.by_method.length ? tbl(['Método', 'Transacciones', 'Monto'], cur.totals.by_method.map((r) => html`<tr><td>${r.method}</td><td>${r.n}</td><td>${money(r.amt)}</td></tr>`)) : ''}
    <form data-submit="cashClose" class="mt"><div class="frm"><div><label>Efectivo contado (USD)</label><input name="counted" type="number" step="0.01" min="0" required></div><div><label>Observación</label><input name="note"></div></div><button class="btn err mt">Cerrar caja</button></form></div>`
    : html`<div class="card"><h2>Abrir caja</h2><p class="muted">Necesitas una caja abierta para cobrar en efectivo.</p><form data-submit="cashOpen" class="row"><div><label>Fondo inicial (USD)</label><input name="opening" type="number" step="0.01" min="0" value="0" required></div><button class="btn mt" style="align-self:end">Abrir caja</button></form></div>`}
    <div class="card"><h2>Historial</h2>${hist.length ? tbl(['#', 'Apertura', 'Cierre', 'Esperado', 'Contado', 'Dif.', ''], hist.map((s) => html`<tr><td>${s.id}</td><td>${fdt(s.opened_at)}</td><td>${s.closed_at ? fdt(s.closed_at) : '—'}</td><td>${s.expected_cents == null ? '—' : money(s.expected_cents)}</td><td>${s.counted_cents == null ? '—' : money(s.counted_cents)}</td><td style="color:${s.counted_cents - s.expected_cents ? 'var(--err)' : 'inherit'}">${s.counted_cents == null ? '—' : money(s.counted_cents - s.expected_cents)}</td><td><button class="btn sm sec" data-act="cashPrint" data-id="${s.id}">Imprimir</button></td></tr>`)) : empty('Sin cierres todavía.')}</div>`);
}, OFF);
App.A.cashOpen = (f) => guard($('button', f), async () => { await api('/office/cash/open', { method: 'POST', body: { opening_cents: Math.round(parseFloat(formObj(f).opening) * 100) } }); toast('Caja abierta', 'ok'); dispatch(); });
App.A.cashClose = async (f) => { const o = formObj(f); if (!(await confirmBox('Cerrar caja', 'Se calculará la diferencia contra el efectivo esperado. ¿Continuar?', 'Cerrar caja'))) return; await guard($('button', f), async () => { const r = await api('/office/cash/close', { method: 'POST', body: { counted_cents: Math.round(parseFloat(o.counted) * 100), note: o.note } }); modal('Caja cerrada', html`<p>Esperado: <b>${money(r.expected_cents)}</b><br>Contado: <b>${money(r.counted_cents)}</b><br>Diferencia: <b style="color:${r.difference_cents ? 'var(--err)' : 'var(--ok)'}">${money(r.difference_cents)}</b></p><button class="btn" data-act="cashPrint" data-id="${r.id}">Imprimir cierre</button>`, { onclose: dispatch }); }); };
App.A.cashPrint = (el) => openPrint(`/office/cash/${el.dataset.id}/print`);
