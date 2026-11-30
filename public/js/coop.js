/* Cooperativa: panel, viajes, hojas de ruta, frecuencias, flota, plantillas, personal, configuración, reportes y auditoría */
'use strict';
const CO = ['COOP_ADMIN'];
const canWrite = () => App.user.role === 'COOP_ADMIN';

/* ---------- CRUD genérico basado en definición de campos ---------- */
const CR = {};
function fieldHtml(f, v) {
  const val = v == null ? (f.def ?? '') : v, req = f.required ? raw('required') : '', cls = f.full ? 'full' : '';
  let input;
  if (f.type === 'select') input = html`<select name="${f.name}" ${req}>${f.empty ? html`<option value="">${f.empty}</option>` : ''}${(f.options || []).map((o) => html`<option value="${o[0]}" ${String(o[0]) === String(val) ? raw('selected') : ''}>${o[1]}</option>`)}</select>`;
  else if (f.type === 'checks') { // varias opciones marcables (p. ej. los buses de un grupo)
    const on = (Array.isArray(val) ? val : []).map(String);
    input = html`<div class="row" style="flex-wrap:wrap;gap:6px 18px">${(f.options || []).length ? f.options.map((o) => html`<label style="font-weight:400"><input type="checkbox" name="${f.name}" value="${o[0]}" ${on.includes(String(o[0])) ? raw('checked') : ''}> ${o[1]}</label>`) : html`<span class="small muted">${f.none || 'Sin opciones'}</span>`}</div>`;
  }
  else if (f.type === 'checkbox') return html`<div class="${cls}"><label><input type="checkbox" name="${f.name}" ${val === 1 || val === true || val === '1' ? raw('checked') : ''}> ${f.label}</label></div>`;
  else if (f.type === 'textarea') input = html`<textarea name="${f.name}" rows="3" ${req}>${val}</textarea>`;
  else input = html`<input name="${f.name}" type="${f.type || 'text'}" value="${val}" ${f.step ? raw(`step="${f.step}"`) : ''} ${f.min != null ? raw(`min="${f.min}"`) : ''} ${f.max != null ? raw(`max="${f.max}"`) : ''} ${f.maxlength ? raw(`maxlength="${f.maxlength}"`) : ''} ${f.ph ? raw(`placeholder="${esc(f.ph)}"`) : ''} ${f.pattern ? raw(`pattern="${esc(f.pattern)}" inputmode="numeric"`) : ''} ${f.title ? raw(`title="${esc(f.title)}"`) : ''} ${req}>`;
  return html`<div class="${cls}"><label>${f.label}</label>${input}${f.hint ? html`<div class="small muted">${f.hint}</div>` : ''}</div>`;
}
async function crudRender(box, spec) {
  CR[spec.key] = spec;
  if (spec.load) spec.ctx = await spec.load();
  spec.rows = await api(spec.url);
  const w = (spec.canWrite ? spec.canWrite() : canWrite()) && spec.write !== false;
  // El botón «+ Nuevo» se muestra aunque la tabla no tenga título (Cooperativas, Flota y Personal no lo tienen)
  paint(box, html`<div class="card">${spec.title || w ? html`<div class="row spread mb">${spec.title ? html`<h2 style="margin:0">${spec.title}</h2>` : html`<span></span>`}${w ? html`<button class="btn sm" data-act="crNew" data-k="${spec.key}">+ ${spec.newLabel || 'Nuevo'}</button>` : ''}</div>` : ''}
    ${spec.rows.length ? tbl([...spec.cols.map((c) => c[0]), ''], spec.rows.map((r) => html`<tr>${spec.cols.map((c) => html`<td>${c[1](r, spec.ctx)}</td>`)}<td class="right nowrap">${spec.extra ? spec.extra(r) : ''}${w ? html`<button class="btn sm sec" data-act="crEdit" data-k="${spec.key}" data-id="${r.id}">Editar</button> ${spec.del === false ? '' : html`<button class="btn sm err" data-act="crDel" data-k="${spec.key}" data-id="${r.id}">✕</button>`}` : ''}</td></tr>`)) : empty(spec.emptyMsg || 'Sin registros todavía.')}</div>`);
}
function crudForm(k, id) {
  const s = CR[k], row = id ? s.rows.find((r) => String(r.id) === String(id)) : null, fields = typeof s.fields === 'function' ? s.fields(s.ctx, row) : s.fields;
  modal(row ? 'Editar ' + (s.single || 'registro') : s.newLabel || 'Nuevo ' + (s.single || 'registro'), html`<form data-submit="crSave" data-k="${k}" data-id="${id || ''}"><div class="frm">${fields.map((f) => fieldHtml(f, row ? row[f.name] : undefined))}</div><div class="row mt"><button class="btn">Guardar</button><button type="button" class="btn ghost" data-act="closeModal">Cancelar</button></div></form>`, { wide: s.wide });
}
App.A.crNew = (el) => crudForm(el.dataset.k);
App.A.crEdit = (el) => crudForm(el.dataset.k, el.dataset.id);
App.A.crSave = async (f) => {
  const s = CR[f.dataset.k], id = f.dataset.id, fields = typeof s.fields === 'function' ? s.fields(s.ctx, null) : s.fields, o = formObj(f), body = {};
  for (const fl of fields) {
    const v = o[fl.name];
    if (fl.type === 'checks') body[fl.name] = [...f.querySelectorAll(`input[name="${fl.name}"]:checked`)].map((x) => Number(x.value));
    else if (fl.type === 'checkbox') body[fl.name] = v ? 1 : 0;
    else if (fl.type === 'number') body[fl.name] = v === '' || v == null ? null : (fl.cents ? Math.round(parseFloat(v) * 100) : Number(v));
    else if (fl.num) body[fl.name] = v === '' ? null : Number(v);
    else if (v !== undefined) body[fl.name] = v;
  }
  if (s.transform) s.transform(body);
  await guard($('button', f), async () => {
    const r = await api(id ? `${s.url}/${id}` : s.url, { method: id ? 'PUT' : 'POST', body });
    if (s.after) await s.after(r, body, id); // pasos extra después de guardar (p. ej. buses del grupo)
    closeModal(); toast('Guardado', 'ok');
    const temp = r && (r.temp_password || r.admin_temp_password); // admin_temp_password: administrador inicial de una cooperativa nueva
    if (temp) modal('Usuario creado', html`<p>Entrega esta contraseña temporal (se pedirá cambiarla al ingresar):</p><div class="alert ok mono" style="font-size:1.4rem;text-align:center">${temp}</div>`);
    await crudRender($('#crud_' + s.key) || view(), s);
    if (s.onSaved) s.onSaved();
  });
};
App.A.crDel = async (el) => { const s = CR[el.dataset.k]; if (!(await confirmBox('Eliminar', '¿Eliminar este registro? Si tiene historial, se desactivará.', 'Eliminar'))) return; try { await api(`${s.url}/${el.dataset.id}`, { method: 'DELETE' }); toast('Hecho', 'ok'); await crudRender($('#crud_' + s.key) || view(), s); } catch (e) { toast(e.message, 'err'); } };
const yesno = (v) => (v ? html`<span class="chip ok">Sí</span>` : html`<span class="chip gray">No</span>`);

/* ---------- Panel ---------- */
route('/coop', async () => {
  const [d, r] = await Promise.all([api('/coop/dashboard'), api('/coop/reports/sales')]);
  paint(view(), html`<h1>Panel de la cooperativa</h1>
    <div class="grid g4 mb"><div class="card kpi"><span>Ventas hoy</span><b>${money(d.today.revenue)}</b><span>${d.today.tickets} boletos</span></div><div class="card kpi"><span>Ventas del mes</span><b>${money(d.month.revenue)}</b><span>${d.month.tickets} boletos</span></div>
    <a class="card kpi" style="color:inherit" href="#/coop/trips"><span>Viajes hoy</span><b>${d.trips_today}</b><span>ver detalle</span></a><div class="card kpi"><span>Pagos por validar</span><b>${d.pending_payments}</b><span>en oficina</span></div></div>
    ${d.alerts.length ? html`<div class="alert warn"><b>Alertas de cumplimiento</b><ul style="margin:6px 0 0">${d.alerts.map((a) => html`<li>${a}</li>`)}</ul></div>` : ''}
    <div class="grid g2"><div class="card"><h3>Ventas últimos 30 días</h3>${r.by_day.length ? bars(r.by_day.slice(-14), 'day', 'revenue') : empty('Sin ventas')}</div><div class="card"><h3>Ocupación y canales</h3><div class="kpi mb"><b>${r.occupancy == null ? '—' : r.occupancy + '%'}</b><span>ocupación promedio</span></div>${bars(r.by_channel, 'channel', 'revenue')}</div></div>
    <div class="card mt"><h3>Accesos rápidos</h3><div class="row"><a class="btn sec" href="#/coop/sheets">Generar hoja de ruta</a><a class="btn sec" href="#/coop/frequencies">Frecuencias y tarifas</a><a class="btn sec" href="#/coop/buses">Flota</a><a class="btn sec" href="#/coop/reports">Reportes</a></div></div>`);
}, CO);

/* ---------- Viajes ---------- */
route('/coop/trips', async (p, q) => {
  const date = q.date || todayStr(), trips = await api('/coop/trips?date=' + date);
  paint(view(), html`<div class="row spread"><h1>Viajes</h1><div class="row"><input type="date" value="${date}" style="width:auto" data-change="coopDate">${canWrite() ? html`<button class="btn" data-act="tripNew">+ Viaje manual</button>` : ''}</div></div>
    <div class="card">${trips.length ? tbl(['Hora', 'Ruta', 'Bus', 'Chofer', 'Andén', 'Vendidos', 'Ingresos', 'Estado', ''], trips.map((t) => html`<tr><td><b>${ftime(t.depart_at)}</b></td><td>${t.origin}→${t.dest}</td><td>${t.bus_number} · ${t.plate}</td><td>${t.driver || '—'}</td><td>${t.platform || '—'}</td><td>${t.sold}/${t.capacity}</td><td>${money(t.revenue_cents)}</td><td>${chip(t.status)}</td>
      <td class="nowrap right"><button class="btn sm sec" data-act="manifest" data-id="${t.id}">Manifiesto</button> ${canWrite() && !['EN_RUTA', 'FINALIZADO', 'CANCELADO'].includes(t.status) ? html`<button class="btn sm sec" data-act="tripEdit" data-id="${t.id}">Asignar</button> <button class="btn sm err" data-act="tripCancel" data-id="${t.id}">Cancelar</button>` : ''}</td></tr>`)) : empty('No hay viajes en esta fecha. Genera y publica una hoja de ruta.', '🚌')}</div>`);
  window.__trips = trips;
}, CO);
App.A.coopDate = (el) => go('/coop/trips?date=' + el.value);
// HU-51: un solo rol Bus; cualquiera del personal Bus puede ir como chofer o como acompañante
async function staffLists() { const u = await api('/coop/users'), crew = u.filter((x) => x.role === 'BUS' && x.active); return { drivers: crew, assistants: crew, buses: (await api('/coop/buses')).filter((b) => b.status === 'ACTIVO') }; }
App.A.tripEdit = async (el) => {
  const t = window.__trips.find((x) => String(x.id) === el.dataset.id), L = await staffLists();
  modal('Asignar viaje ' + ftime(t.depart_at), html`<form data-submit="tripSave" data-id="${t.id}"><div class="frm"><div><label>Bus</label><select name="bus_id">${opts(L.buses, t.bus_id, (b) => b.id, (b) => `${b.number} · ${b.plate}`)}</select></div><div><label>Chofer</label><select name="driver_id"><option value="">—</option>${opts(L.drivers, t.driver_id, (u) => u.id, (u) => `${u.nombres} ${u.apellidos}`)}</select></div>
    <div><label>Acompañante (opcional)</label><select name="assistant_id"><option value="">—</option>${opts(L.assistants, t.assistant_id, (u) => u.id, (u) => `${u.nombres} ${u.apellidos}`)}</select></div><div><label>Andén</label><input name="platform" value="${t.platform || ''}"></div></div><button class="btn mt">Guardar</button></form>`);
};
App.A.tripSave = (f) => guard($('button', f), async () => { const o = formObj(f); await api('/coop/trips/' + f.dataset.id, { method: 'PUT', body: { bus_id: +o.bus_id, driver_id: o.driver_id ? +o.driver_id : null, assistant_id: o.assistant_id ? +o.assistant_id : null, platform: o.platform } }); closeModal(); toast('Guardado', 'ok'); dispatch(); });
App.A.tripCancel = async (el) => { const r = await promptBox('Cancelar viaje', 'Motivo (se notificará a los pasajeros)', { area: true, okLabel: 'Cancelar viaje' }); if (!r) return; try { const x = await api(`/coop/trips/${el.dataset.id}/cancel`, { method: 'POST', body: { reason: r } }); toast(`Viaje cancelado. ${x.orders} órdenes afectadas, ${x.refunds_pending} con devolución pendiente.`, 'ok'); dispatch(); } catch (e) { toast(e.message, 'err'); } };
App.A.tripNew = async () => {
  const [fr, L] = await Promise.all([api('/coop/frequencies'), staffLists()]);
  modal('Viaje manual', html`<form data-submit="tripCreate"><div class="frm"><div><label>Frecuencia</label><select name="frequency_id">${fr.filter((f) => f.active).map((f) => html`<option value="${f.id}">${f.depart_time} ${f.origin} → ${f.dest}</option>`)}</select></div><div><label>Fecha</label><input type="date" name="date" value="${todayStr()}" required></div>
    <div><label>Bus</label><select name="bus_id">${opts(L.buses, '', (b) => b.id, (b) => `${b.number} · ${b.plate}`)}</select></div><div><label>Chofer</label><select name="driver_id"><option value="">—</option>${opts(L.drivers, '', (u) => u.id, (u) => `${u.nombres} ${u.apellidos}`)}</select></div></div><button class="btn mt">Crear viaje</button></form>`);
};
App.A.tripCreate = (f) => guard($('button', f), async () => { const o = formObj(f); await api('/coop/trips', { method: 'POST', body: { frequency_id: +o.frequency_id, date: o.date, bus_id: +o.bus_id, driver_id: o.driver_id ? +o.driver_id : null } }); closeModal(); toast('Viaje creado', 'ok'); dispatch(); });

/* ---------- Hojas de ruta ---------- */
route('/coop/sheets', async () => {
  const list = await api('/coop/route-sheets');
  paint(view(), html`<div class="row spread"><h1>Hojas de ruta</h1>${canWrite() ? html`<a class="btn" href="#/coop/sheets/new">+ Generar hoja de ruta</a>` : ''}</div><div class="card">${list.length ? tbl(['Grupo', 'Desde', 'Hasta', 'Asignaciones', 'Estado', ''], list.map((s) => html`<tr><td>${s.group_name}</td><td>${fdate(s.start_date)}</td><td>${fdate(s.end_date)}</td><td>${s.entries}</td><td>${chip(s.status)}</td><td class="right"><a class="btn sm sec" href="#/coop/sheets/${s.id}">Abrir</a></td></tr>`)) : empty('Aún no hay hojas de ruta. Genera una para programar los viajes.', '🗓️')}</div>`);
}, CO);
let SH = null;
route('/coop/sheets/new', async () => {
  const [groups, freqs] = await Promise.all([api('/coop/bus-groups'), api('/coop/frequencies')]);
  SH = { groups, freqs: freqs.filter((f) => f.active), preview: null };
  const t = addD(todayStr(), 1);
  paint(view(), html`<a href="#/coop/sheets" class="small">◀ Hojas de ruta</a><h1>Generar hoja de ruta</h1>
    <div class="card"><p class="muted small">El sistema rota los buses del grupo entre las frecuencias día a día: cada bus recorre todas las posiciones (incluida la "parada" si sobran buses). Puedes ajustar manualmente cada celda antes de guardar.</p>
    <form data-submit="shPreview"><div class="frm"><div><label>Grupo de buses</label><select name="group_id" required>${opts(groups, '')}</select></div><div><label>Desde</label><input type="date" name="start_date" value="${t}" required></div><div><label>Hasta</label><input type="date" name="end_date" value="${addD(t, 6)}" required></div><div><label>Descanso mínimo (min)</label><input type="number" name="rest_min" value="60" min="0"></div></div>
    <label class="mt">Frecuencias a cubrir</label><div class="row">${SH.freqs.map((f) => html`<label class="chip" style="padding:6px 12px;cursor:pointer"><input type="checkbox" name="f_${f.id}" checked> ${f.depart_time} ${f.origin}→${f.dest}</label>`)}</div><button class="btn mt">Generar vista previa</button></form></div><div id="shOut"></div>`);
}, CO);
App.A.shPreview = async (f) => {
  const o = formObj(f), ids = SH.freqs.filter((x) => o['f_' + x.id]).map((x) => x.id);
  if (!ids.length) return toast('Selecciona al menos una frecuencia', 'err');
  await guard($('button', f), async () => { SH.req = { group_id: +o.group_id, start_date: o.start_date, end_date: o.end_date, rest_min: +o.rest_min, frequency_ids: ids }; SH.preview = await api('/coop/route-sheets/preview', { method: 'POST', body: SH.req }); shDraw(); });
};
function sheetGrid(entries, freqs, buses, editable) {
  const dates = [...new Set(entries.map((e) => e.date))], slots = [...new Set(entries.map((e) => e.slot))].sort((a, b) => a - b), by = {};
  entries.forEach((e, i) => { by[e.date + '|' + e.slot] = [e, i]; });
  return html`<div class="tbl"><table class="sheet"><thead><tr><th>Fecha</th>${slots.map((s) => { const f = freqs[s]; return html`<th>${f ? html`${f.depart_time}<br><span style="text-transform:none">${f.origin}→${f.dest}</span>` : 'PARADA'}</th>`; })}</tr></thead>
    <tbody>${dates.map((d) => html`<tr><td class="nowrap"><b>${fdate(d)}</b></td>${slots.map((s) => { const x = by[d + '|' + s]; if (!x) return html`<td>—</td>`; const [e, i] = x; const par = !e.frequency_id; return html`<td class="${par ? 'par' : ''}">${editable ? html`<select data-change="shCell" data-i="${i}" style="min-height:30px;padding:2px">${opts(buses, e.bus_id, (b) => b.id, (b) => 'Bus ' + b.number)}</select>` : html`<b>Bus ${e.bus_number}</b><br><small>${e.driver || ''}</small>`}</td>`; })}</tr>`)}</tbody></table></div>`;
}
function shDraw() {
  const p = SH.preview;
  paint($('#shOut'), html`<div class="card mt"><h2>Vista previa</h2>${p.warnings.map((w) => html`<div class="alert warn">${w}</div>`)}${p.conflicts.length ? html`<div class="alert err"><b>Conflictos detectados:</b><ul style="margin:4px 0 0">${p.conflicts.slice(0, 6).map((c) => html`<li>${c}</li>`)}</ul></div>` : html`<div class="alert ok">Sin conflictos de horario ni descanso.</div>`}
    <div class="small muted mb">${p.positions} posiciones · ${p.parada_count} bus(es) en parada por día. Cambia la celda para ajustar manualmente.</div>${sheetGrid(p.entries, p.frequencies, p.buses, true)}
    <div class="row mt"><button class="btn" data-act="shSave" data-pub="0">Guardar borrador</button><button class="btn ok" data-act="shSave" data-pub="1">Guardar y publicar viajes</button></div></div>`);
}
App.A.shCell = (el) => { SH.preview.entries[+el.dataset.i].bus_id = +el.value; };
App.A.shSave = async (el) => guard(el, async () => {
  const r = await api('/coop/route-sheets', { method: 'POST', body: { ...SH.req, entries: SH.preview.entries } });
  if (el.dataset.pub === '1') { const x = await api(`/coop/route-sheets/${r.id}/publish`, { method: 'POST', body: { force: true } }); toast(`Publicada: ${x.created} viajes creados, ${x.updated} actualizados`, 'ok'); } else toast('Borrador guardado', 'ok');
  go('/coop/sheets/' + r.id);
});
route('/coop/sheets/:id', async (p) => {
  const s = await api('/coop/route-sheets/' + p.id), freqs = {}; const fr = await api('/coop/frequencies');
  const slotsF = {}; s.entries.forEach((e) => { if (e.frequency_id) slotsF[e.slot] = fr.find((f) => f.id === e.frequency_id); });
  paint(view(), html`<a href="#/coop/sheets" class="small">◀ Hojas de ruta</a><div class="row spread"><h1>Hoja ${fdate(s.start_date)} → ${fdate(s.end_date)}</h1><div class="row">${chip(s.status)}<button class="btn sec" data-act="shPrint" data-id="${s.id}">🖨️ Imprimir</button>${canWrite() && s.status !== 'PUBLICADA' ? html`<button class="btn ok" data-act="shPublish" data-id="${s.id}">Publicar viajes</button><button class="btn err" data-act="shDelete" data-id="${s.id}">Eliminar</button>` : ''}</div></div>
    <div class="card">${sheetGrid(s.entries, slotsF, [], false)}</div>`);
  void freqs;
}, CO);
App.A.shPrint = (el) => openPrint(`/coop/route-sheets/${el.dataset.id}/print`);
App.A.shPublish = (el) => guard(el, async () => { try { const x = await api(`/coop/route-sheets/${el.dataset.id}/publish`, { method: 'POST', body: {} }); toast(`${x.created} viajes creados, ${x.updated} actualizados`, 'ok'); dispatch(); } catch (e) { if (e.code === 'CONFLICTS' && (await confirmBox('Conflictos', e.message + '. ¿Publicar de todas formas?', 'Publicar'))) { const x = await api(`/coop/route-sheets/${el.dataset.id}/publish`, { method: 'POST', body: { force: true } }); toast(`${x.created} viajes creados`, 'ok'); dispatch(); } else if (e.code !== 'CONFLICTS') throw e; } });
App.A.shDelete = async (el) => { if (!(await confirmBox('Eliminar borrador', '¿Eliminar esta hoja de ruta?', 'Eliminar'))) return; try { await api('/coop/route-sheets/' + el.dataset.id, { method: 'DELETE' }); go('/coop/sheets'); } catch (e) { toast(e.message, 'err'); } };

/* ---------- Frecuencias y tarifas ---------- */
let FQ = null;
/* ---------- Rutas destacadas (HU-40) ---------- */
route('/coop/featured', async () => {
  const [st, list] = await Promise.all([api('/coop/featured-routes'), api('/coop/frequencies')]);
  const on = new Set(st.items), full = st.used >= st.limit;
  const vig = (st.purchases || []).filter((p) => p.state === 'VIGENTE'), hasta = vig.length ? vig.map((p) => p.ends_on).sort()[0] : null;
  paint(view(), html`<h1>Rutas destacadas</h1><p class="muted">Las rutas destacadas aparecen primero en la portada. Los espacios se compran al Administrador de la plataforma; marca con la estrella las rutas que quieres destacar.</p>
    <div class="card"><div class="row spread mb"><b>${st.used} de ${st.limit} espacios usados</b>${full && st.limit ? html`<span class="chip warn">Cupo completo</span>` : ''}</div>
    ${st.limit === 0 ? html`<div class="alert">Tu cooperativa no tiene espacios vigentes. Cómpralos al Administrador de la plataforma.</div>` : html`<p class="small muted">Espacios vigentes: ${vig.map((p) => `${p.slots} hasta el ${fdate(p.ends_on)}`).join(' · ')}${hasta ? '. Al vencer, se quitan las rutas que excedan el cupo.' : ''}</p>`}
    ${list.filter((f) => f.active).map((f) => { const is = on.has(f.id), off = (!is && full) || !canWrite(); return html`<div class="row" style="padding:8px 0;border-bottom:1px solid var(--line)"><button class="btn ghost sm" style="font-size:1.35rem;line-height:1;padding:2px 8px;color:${is ? '#E0A800' : 'var(--muted)'}" data-act="featToggle" data-id="${f.id}" data-on="${is ? 1 : 0}" ${off ? raw('disabled') : ''} aria-pressed="${is ? 'true' : 'false'}" title="${is ? 'Quitar de destacadas' : off && canWrite() ? 'Sin espacios libres' : 'Destacar esta ruta'}">${is ? '★' : '☆'}</button><b>${f.depart_time}</b> ${f.origin} → ${f.dest} <span class="small muted">${f.kind === 'DIRECTA' ? 'directo' : 'con paradas'}</span></div>`; })}</div>`);
}, CO);
App.A.featToggle = async (el) => { const add = el.dataset.on !== '1'; try { await api(add ? '/coop/featured-routes' : '/coop/featured-routes/' + el.dataset.id, { method: add ? 'POST' : 'DELETE', body: add ? { frequency_id: +el.dataset.id } : undefined }); } catch (e) { toast(e.message, 'err'); } dispatch(); };
route('/coop/frequencies', async () => {
  const [list, terms, groups] = await Promise.all([api('/coop/frequencies'), api('/coop/terminals'), api('/coop/bus-groups')]);
  FQ = { list, terms, groups };
  paint(view(), html`<div class="row spread"><h1>Frecuencias y tarifas</h1>${canWrite() ? html`<button class="btn" data-act="fqNew">+ Nueva frecuencia</button>` : ''}</div>
    <div class="card">${list.length ? tbl(['Salida', 'Grupo', 'Ruta', 'Paradas', 'Duración', 'Días', 'Tarifa completa', 'Resolución ANT', 'Estado', ''], list.map((f) => { const full = f.fares.find((x) => x.from_ord === 0 && x.to_ord === f.stops.length - 1); return html`<tr><td><b>${f.depart_time}</b></td><td class="small">${(FQ.groups.find((g) => g.id === f.group_id) || {}).name || '—'}</td><td>${f.origin} → ${f.dest}</td><td>${f.stops.map((s, i) => (i && i < f.stops.length - 1 && s.days !== '1111111' ? `${s.city} (${DOW1.filter((d, k) => s.days[k] === '1').join('')})` : s.city)).join(' · ')}</td><td>${dur(f.duration_min)}</td><td class="small">${['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((d, i) => (f.days[i] === '1' ? d : '·')).join(' ')}</td><td>${full ? money(full.price_cents) : '—'}</td><td class="small">${f.resolution_number || '—'}</td><td>${f.active ? chip('ACTIVO') : chip('BAJA')}</td><td class="right nowrap">${canWrite() ? html`<button class="btn sm sec" data-act="fqEdit" data-id="${f.id}">Editar</button> <button class="btn sm err" data-act="fqDel" data-id="${f.id}">✕</button>` : ''}</td></tr>`; })) : empty('Define tu primera frecuencia (ruta, horario y tarifas).', '🛣️')}</div>`);
}, CO);
const DOW1 = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
const termOpts = () => FQ.terms.map((t) => [t.id, `${t.city} · ${t.name}`]);
App.A.fqNew = () => fqOpen(null);
App.A.fqEdit = (el) => fqOpen(FQ.list.find((f) => String(f.id) === el.dataset.id));
function fqOpen(f) {
  FQ.cur = f ? { id: f.id, stops: f.stops.map((s) => ({ terminal_id: s.terminal_id, minutes: s.minutes, km: s.km, days: s.days || '1111111' })), fares: Object.fromEntries(f.fares.map((x) => [x.from_ord + '-' + x.to_ord, x.price_cents])) } : { id: null, stops: [{ terminal_id: FQ.terms[0].id, minutes: 0, km: 0 }, { terminal_id: FQ.terms[1].id, minutes: 240, km: 200 }], fares: {} };
  modal(f ? 'Editar frecuencia' : 'Nueva frecuencia', html`<form data-submit="fqSave"><div class="frm"><div><label>Hora de salida</label><input type="time" name="depart_time" value="${f ? f.depart_time : '07:00'}" required></div><div><label>Duración total (min)</label><input type="number" name="duration_min" min="15" value="${f ? f.duration_min : 240}" required data-change="fqDur"></div>
    <div><label>Grupo de buses</label><select name="group_id" required><option value="">— elige un grupo —</option>${opts(FQ.groups, f ? f.group_id : '')}</select></div>
    <div><label>N.º de resolución ANT</label><input name="resolution_number" value="${f ? f.resolution_number || '' : ''}" required minlength="5" placeholder="ANT-2026-0451"></div><div><label>Fecha de resolución</label><input type="date" name="resolution_date" value="${f ? f.resolution_date || '' : ''}"></div></div>
    <label class="mt">Días de operación</label><div class="row">${['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((d, i) => html`<label class="chip" style="cursor:pointer"><input type="checkbox" name="d${i}" ${(!f || f.days[i] === '1') ? raw('checked') : ''}> ${d}</label>`)}</div>
    <label class="mt"><input type="checkbox" name="active" ${(!f || f.active) ? raw('checked') : ''}> Frecuencia activa</label>
    <h3 class="mt">Paradas (primera = origen, última = destino)</h3><div id="fqStops"></div><button type="button" class="btn sm sec" data-act="fqAddStop">+ Agregar parada intermedia</button>
    <h3 class="mt">Tarifas por tramo (USD)</h3><div class="row mb"><input id="fqFull" type="number" step="0.05" min="0.5" placeholder="Tarifa completa origen→destino" style="max-width:260px"><button type="button" class="btn sm sec" data-act="fqCalc">Calcular proporcional a los km</button></div><div id="fqFares"></div>
    <button class="btn mt block lg">Guardar frecuencia</button></form>`, { wide: true });
  fqStops(); fqFares();
}
function fqStops() {
  const S = FQ.cur.stops;
  paint($('#fqStops'), html`${S.map((s, i) => html`<div class="row mb" style="align-items:end"><div class="grow" style="min-width:200px"><label>${i === 0 ? 'Origen' : i === S.length - 1 ? 'Destino' : 'Parada ' + i}</label><select data-change="fqStopSet" data-i="${i}" data-k="terminal_id">${termOpts().map((o) => html`<option value="${o[0]}" ${o[0] === s.terminal_id ? raw('selected') : ''}>${o[1]}</option>`)}</select></div>
    <div style="width:110px"><label>Minutos</label><input type="number" value="${s.minutes}" ${i === 0 || i === S.length - 1 ? raw('disabled') : ''} data-change="fqStopSet" data-i="${i}" data-k="minutes"></div><div style="width:110px"><label>Km</label><input type="number" value="${s.km}" ${i === 0 ? raw('disabled') : ''} data-change="fqStopSet" data-i="${i}" data-k="km"></div>${i > 0 && i < S.length - 1 ? html`<div><label>Se detiene</label><div class="row" style="gap:2px">${DOW1.map((d, k) => html`<label class="chip" style="padding:4px 6px;cursor:pointer" title="${['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'][k]}"><input type="checkbox" data-change="fqStopDay" data-i="${i}" data-k="${k}" ${(s.days || '1111111')[k] === '1' ? raw('checked') : ''}>${d}</label>`)}</div></div><button type="button" class="btn sm err" data-act="fqDelStop" data-i="${i}">✕</button>` : ''}</div>`)}`);
}
App.A.fqStopSet = (el) => { const s = FQ.cur.stops[+el.dataset.i]; s[el.dataset.k] = +el.value; if (el.dataset.k === 'terminal_id') return; };
App.A.fqStopDay = (el) => { const s = FQ.cur.stops[+el.dataset.i], d = (s.days || '1111111').split(''); d[+el.dataset.k] = el.checked ? '1' : '0'; s.days = d.join(''); };
App.A.fqDur = (el) => { const S = FQ.cur.stops; S[S.length - 1].minutes = +el.value; fqStops(); };
App.A.fqAddStop = () => { const S = FQ.cur.stops, last = S[S.length - 1], prev = S[S.length - 2]; S.splice(S.length - 1, 0, { terminal_id: FQ.terms[0].id, minutes: Math.round((prev.minutes + last.minutes) / 2), km: Math.round((prev.km + last.km) / 2) }); fqStops(); fqFares(); };
App.A.fqDelStop = (el) => { FQ.cur.stops.splice(+el.dataset.i, 1); FQ.cur.fares = {}; fqStops(); fqFares(); };
function fqFares() {
  const S = FQ.cur.stops, rows = [];
  for (let a = 0; a < S.length - 1; a++) for (let b = a + 1; b < S.length; b++) rows.push([a, b]);
  const cityOf = (i) => (FQ.terms.find((t) => t.id === S[i].terminal_id) || {}).city;
  paint($('#fqFares'), html`<div class="tbl"><table><thead><tr><th>Tramo</th><th>Tarifa (USD)</th></tr></thead><tbody>${rows.map(([a, b]) => html`<tr><td>${cityOf(a)} → ${cityOf(b)}</td><td><input type="number" step="0.05" min="0.5" style="max-width:120px" data-change="fqFareSet" data-key="${a}-${b}" value="${FQ.cur.fares[a + '-' + b] ? (FQ.cur.fares[a + '-' + b] / 100).toFixed(2) : ''}" required></td></tr>`)}</tbody></table></div>`);
}
App.A.fqFareSet = (el) => { FQ.cur.fares[el.dataset.key] = Math.round(parseFloat(el.value) * 100); };
App.A.fqCalc = () => {
  const full = Math.round(parseFloat($('#fqFull').value) * 100); if (!(full > 0)) return toast('Ingresa la tarifa completa', 'err');
  const S = FQ.cur.stops, total = S[S.length - 1].km || 1;
  for (let a = 0; a < S.length - 1; a++) for (let b = a + 1; b < S.length; b++) FQ.cur.fares[a + '-' + b] = Math.max(50, Math.round(full * (S[b].km - S[a].km) / total / 5) * 5);
  fqFares();
};
App.A.fqSave = async (f) => {
  const o = formObj(f), c = FQ.cur, S = c.stops; S[S.length - 1].minutes = +o.duration_min;
  const fares = Object.entries(c.fares).map(([k, v]) => { const [a, b] = k.split('-').map(Number); return { from_ord: a, to_ord: b, price_cents: v }; }).filter((x) => x.price_cents > 0);
  const need = S.length * (S.length - 1) / 2; if (fares.length !== need) return toast(`Completa las ${need} tarifas de la matriz`, 'err');
  const body = { group_id: +o.group_id || null, depart_time: o.depart_time, duration_min: +o.duration_min, resolution_number: o.resolution_number, resolution_date: o.resolution_date || null, days: [0, 1, 2, 3, 4, 5, 6].map((i) => (o['d' + i] ? '1' : '0')).join(''), active: o.active ? 1 : 0, stops: S, fares };
  await guard($('button', f), async () => { await api(c.id ? '/coop/frequencies/' + c.id : '/coop/frequencies', { method: c.id ? 'PUT' : 'POST', body }); closeModal(); toast('Frecuencia guardada', 'ok'); dispatch(); });
};
App.A.fqDel = async (el) => { if (!(await confirmBox('Eliminar frecuencia', 'Si tiene viajes, solo se desactivará.', 'Eliminar'))) return; try { const r = await api('/coop/frequencies/' + el.dataset.id, { method: 'DELETE' }); toast(r.deactivated ? 'Desactivada (tiene historial)' : 'Eliminada', 'ok'); dispatch(); } catch (e) { toast(e.message, 'err'); } };

/* ---------- Flota ---------- */
route('/coop/buses', async (p, q) => {
  const tab = q.tab || 'buses';
  paint(view(), html`<h1>Flota</h1><div class="tabs"><a class="${tab === 'buses' ? 'on' : ''}" href="#/coop/buses?tab=buses">Buses</a><a class="${tab === 'groups' ? 'on' : ''}" href="#/coop/buses?tab=groups">Grupos para hoja de ruta</a></div><div id="crud_${tab}"></div>`);
  if (tab === 'groups') return crudRender($('#crud_groups'), { key: 'groups', title: 'Grupos de buses', url: '/coop/bus-groups', single: 'grupo', newLabel: 'Nuevo grupo', wide: true,
    load: async () => ({ buses: await api('/coop/buses') }),
    cols: [['Nombre', (r) => html`<b>${r.name}</b>`], ['Descripción', (r) => r.description || '—'], ['Buses activos', (r) => r.buses]],
    fields: (c, row) => [{ name: 'name', label: 'Nombre', required: true }, { name: 'description', label: 'Descripción', full: true },
      { name: 'bus_ids', label: 'Buses del grupo', type: 'checks', full: true, none: 'Todavía no hay buses: créalos en la pestaña Buses.', hint: 'Marca los buses que rotan en este grupo. Si un bus está en otro grupo, se mueve a este.',
        options: c.buses.map((b) => [b.id, `N.º ${b.number} · ${b.plate}${b.group_name && (!row || b.group_id !== row.id) ? ` (ahora en ${b.group_name})` : ''}`]) }],
    after: (r, body, id) => api(`/coop/bus-groups/${id || r.id}/buses`, { method: 'PUT', body: { bus_ids: body.bus_ids || [] } }) });
  const spec = {
    key: 'buses', title: '', url: '/coop/buses', single: 'bus', newLabel: 'Nuevo bus', wide: true,
    load: async () => ({ groups: await api('/coop/bus-groups'), tpls: await api('/coop/seat-templates') }),
    cols: [['N.º', (r) => html`<b>${r.number}</b>`], ['Placa', (r) => r.plate], ['Grupo', (r) => r.group_name || '—'], ['Chasis / carrocería', (r) => `${r.chassis_brand || ''} / ${r.body_brand || ''}`], ['Año', (r) => r.year || '—'], ['Asientos', (r) => `${r.capacity} · ${r.floors} piso(s)${r.has_bathroom ? ' · 🚻' : ''}`], ['Rev. técnica', (r) => r.tech_review_expires || '—'], ['Estado', (r) => chip(r.status)]],
    extra: (r) => html`<a class="btn sm" href="#/coop/buses/${r.id}/seats">💺 Asientos</a> `,
    fields: (c) => [{ name: 'number', label: 'N.º de unidad', required: true }, { name: 'plate', label: 'Placa', required: true, ph: 'PBA-1234' }, { name: 'group_id', label: 'Grupo', type: 'select', num: true, required: true, empty: '— elige un grupo —', options: c.groups.map((g) => [g.id, g.name]) },
      { name: 'status', label: 'Estado', type: 'select', options: [['ACTIVO', 'Activo'], ['MANTENIMIENTO', 'Mantenimiento'], ['BAJA', 'De baja']] }, { name: 'chassis_brand', label: 'Marca de chasis', required: true }, { name: 'body_brand', label: 'Marca de carrocería', required: true }, { name: 'model', label: 'Modelo' }, { name: 'year', label: 'Año del modelo', type: 'number', required: true, min: 1990 }, { name: 'color', label: 'Color' },
      { name: 'tech_review_expires', label: 'Vence revisión técnica', type: 'date' }, { name: 'registration_expires', label: 'Vence matrícula', type: 'date' }, { name: 'template_id', label: 'Plantilla de asientos (aplica al guardar)', type: 'select', num: true, empty: '— conservar actuales —', options: c.tpls.map((t) => [t.id, `${t.name} (${t.seats})`]) },
      { name: 'has_bathroom', label: 'Tiene baño', type: 'checkbox' }, { name: 'amenities', label: 'Servicios (separados por coma)', full: true, ph: 'Aire acondicionado, WiFi' }],
    transform: (b) => { b.amenities = String(b.amenities || '').split(',').map((x) => x.trim()).filter(Boolean); },
  };
  const orig = crudForm; void orig;
  await crudRender($('#crud_buses'), spec);
  spec.rows.forEach((r) => { r.amenities = (r.amenities || []).join(', '); });
}, CO);
route('/coop/buses/:id/seats', async (p) => {
  const [seats, buses, photos] = await Promise.all([api(`/coop/buses/${p.id}/seats`), api('/coop/buses'), api(`/coop/buses/${p.id}/photos`)]);
  const bus = buses.find((b) => String(b.id) === p.id);
  BE = { id: p.id, bath: bus && bus.has_bathroom, seats: seats.map((s) => ({ ...s, f: s.floor, r: s.row, c: s.col, kind: s.kind || (s.sellable ? 'NORMAL' : 'BLOQUEADO') })), photos, hint: null };
  paint(view(), html`<a href="#/coop/buses" class="small">◀ Flota</a><div class="row spread"><h1>Asientos del bus ${bus ? bus.number : ''}</h1>${canWrite() ? html`<button class="btn ok" data-act="beSave">Guardar asientos</button>` : ''}</div>
    <div class="card"><p class="muted small">Toca un asiento para cambiar su tipo: Normal → VIP → Discapacidad → Bloqueado → Normal. Los asientos 1 y 2 son del chofer y el copiloto. Si el bus ya tiene boletos vendidos puedes cambiar el tipo, pero no agregar ni quitar asientos.</p>
    <div id="beCount" class="small mb"></div><div id="beHint"></div><div class="center" id="beMap"></div></div>
    <div class="card" id="bePhotos"></div>`);
  beDraw(); bePhotos();
}, CO);
let BE = null;
const KIND_NEXT = { NORMAL: 'VIP', VIP: 'DISCAPACIDAD', DISCAPACIDAD: 'BLOQUEADO', BLOQUEADO: 'NORMAL' };
const KIND_LBL = { NORMAL: 'Normal', VIP: 'VIP', DISCAPACIDAD: 'Discap.', BLOQUEADO: 'Bloq.', TRIPULACION: 'Tripul.' };
function beDraw() {
  const n = (k) => BE.seats.filter((s) => s.kind === k).length;
  paint($('#beCount'), html`<b>Normales ${n('NORMAL')}</b> · VIP ${n('VIP')} · Discapacidad ${n('DISCAPACIDAD')} · Bloqueados ${n('BLOQUEADO')}`);
  paint($('#beHint'), BE.hint ? html`<div class="alert info row spread"><span>Afinidad VIP: el asiento ${BE.hint} está junto al que marcaste.</span><button class="btn sm" data-act="beHintOk">Marcar también el asiento ${BE.hint}</button></div>` : '');
  const map = BE.seats.map((s) => ({ id: s.label, label: s.label, floor: s.f, row: s.r, col: s.c, type: KIND_LBL[s.kind], kind: s.kind, status: s.kind === 'BLOQUEADO' ? 'bloqueado-ed' : 'libre' }));
  paint($('#beMap'), seatMapHtml(map, new Set(), BE.bath));
  $$('#beMap .seat').forEach((b) => { b.disabled = false; b.dataset.act = 'beSeat'; b.dataset.l = b.dataset.id; if (b.classList.contains('bloqueado-ed')) b.classList.add('bloqueado'); });
}
/** Asiento pareja en la misma fila y del mismo lado del pasillo (afinidad horizontal) */
function bePartner(s) {
  const row = BE.seats.filter((x) => x.f === s.f && x.r === s.r), cols = [...new Set(BE.seats.filter((x) => x.f === s.f).map((x) => x.c))].sort((a, b) => a - b);
  const gap = cols.find((c, i) => i && c - cols[i - 1] > 1); // primera columna después del pasillo
  const side = (c) => (gap && c >= gap ? 1 : 0);
  return row.find((x) => x !== s && side(x.c) === side(s.c) && Math.abs(x.c - s.c) === 1);
}
App.A.beSeat = (el) => {
  if (!canWrite()) return;
  const s = BE.seats.find((x) => x.label === el.dataset.l); if (!s || s.kind === 'TRIPULACION') return;
  s.kind = KIND_NEXT[s.kind] || 'NORMAL';
  const pair = s.kind === 'VIP' ? bePartner(s) : null;
  BE.hint = pair && pair.kind !== 'VIP' ? pair.label : null;
  beDraw();
};
/* Galería del bus (HU-38): hasta 6 fotos; se muestran en «Mostrar más» de la compra */
function bePhotos() {
  paint($('#bePhotos'), html`<div class="row spread"><h3 style="margin:0">Fotos del bus (${BE.photos.length}/6)</h3>${canWrite() && BE.photos.length < 6 ? html`<div class="row"><input type="file" id="busPhotos" accept="image/png,image/jpeg,image/webp" multiple style="max-width:300px"><button class="btn sm" data-act="bePhotoUp">Subir fotos</button></div>` : ''}</div>
    <div class="row mt" style="flex-wrap:wrap;gap:10px">${BE.photos.length ? BE.photos.map((f, i) => html`<div style="position:relative"><img src="${f.url}" alt="Foto ${i + 1} del bus" style="width:150px;height:100px;object-fit:cover;border-radius:10px;border:1px solid var(--line)">${i === 0 ? html`<span class="chip ok" style="position:absolute;left:6px;top:6px">Portada</span>` : ''}${canWrite() ? html`<button class="iconbtn" style="position:absolute;right:2px;top:2px;background:#fff" data-act="bePhotoDel" data-id="${f.id}" aria-label="Quitar foto">✕</button>` : ''}</div>`) : html`<span class="muted small">Sin fotos. La primera que subas será la portada.</span>`}</div>`);
}
App.A.bePhotoUp = (el) => guard(el, async () => {
  const inp = $('#busPhotos'); if (!inp.files.length) return toast('Elige al menos una imagen', 'err');
  if (inp.files.length + BE.photos.length > 6) return toast('Máximo 6 fotos por bus', 'err');
  const fd = new FormData(); [...inp.files].forEach((f) => fd.append('photos', f));
  BE.photos = await api(`/coop/buses/${BE.id}/photos`, { method: 'POST', form: fd }); bePhotos(); toast('Fotos subidas', 'ok');
});
App.A.bePhotoDel = async (el) => { if (!(await confirmBox('Quitar foto', 'La foto dejará de verse en la compra.', 'Quitar'))) return; try { await api(`/coop/buses/${BE.id}/photos/${el.dataset.id}`, { method: 'DELETE' }); BE.photos = await api(`/coop/buses/${BE.id}/photos`); bePhotos(); } catch (e) { toast(e.message, 'err'); } };
App.A.beHintOk = () => { const s = BE.seats.find((x) => x.label === BE.hint); if (s) s.kind = 'VIP'; BE.hint = null; beDraw(); };
App.A.beSave = (el) => guard(el, async () => { try { await api(`/coop/buses/${BE.id}/seats`, { method: 'PUT', body: { seats: BE.seats.map((s) => ({ f: s.f, r: s.r, c: s.c, label: s.label, seat_type_id: s.seat_type_id, type_name: s.type_name, kind: s.kind })) } }); toast('Asientos guardados', 'ok'); } catch (e) { toast(e.message, 'err'); } });

/* ---------- Plantillas de asientos ---------- */
route('/coop/templates', async () => {
  paint(view(), html`<h1>Plantillas de asientos</h1><p class="muted">Diseña la distribución una vez y aplícala a varios buses (1 o 2 pisos, pasillo, filas VIP).</p><div id="crud_tpl"></div>`);
  await tplRender();
}, CO);
async function tplRender() {
  const rows = await api('/coop/seat-templates');
  paint($('#crud_tpl'), html`<div class="card"><div class="row spread mb"><h2 style="margin:0">Plantillas</h2>${canWrite() ? html`<button class="btn sm" data-act="tplNew">+ Nueva plantilla</button>` : ''}</div>${rows.length ? tbl(['Nombre', 'Pisos', 'Asientos', ''], rows.map((t) => html`<tr><td><b>${t.name}</b></td><td>${t.floors}</td><td>${t.seats}</td><td class="right nowrap"><button class="btn sm sec" data-act="tplView" data-id="${t.id}">Ver</button> ${canWrite() ? html`<button class="btn sm err" data-act="tplDel" data-id="${t.id}">✕</button>` : ''}</td></tr>`)) : empty('Sin plantillas.', '💺')}</div>`);
  window.__tpls = rows;
}
const layoutSeats = (l) => l.map((s) => ({ id: s.f + '-' + s.label, label: s.label, floor: s.f, row: s.r, col: s.c, type: s.type, kind: s.kind, status: 'bloqueado', sellable: 1 }));
const crewNote = html`<p class="small muted">Asientos 1 y 2: chofer y copiloto (no se venden).</p>`;
App.A.tplView = (el) => { const t = window.__tpls.find((x) => String(x.id) === el.dataset.id); modal(t.name, html`<div class="center">${seatMapHtml(layoutSeats(t.layout).map((s) => ({ ...s, status: 'libre' })), new Set(), !!t.has_bathroom)}${crewNote}</div>`, { wide: true }); };
App.A.tplDel = async (el) => { if (!(await confirmBox('Eliminar plantilla', 'Los buses ya creados conservan sus asientos.', 'Eliminar'))) return; try { await api('/coop/seat-templates/' + el.dataset.id, { method: 'DELETE' }); tplRender(); } catch (e) { toast(e.message, 'err'); } };
App.A.tplNew = () => modal('Nueva plantilla', html`<form data-submit="tplGen"><div class="frm"><div class="full"><label>Nombre</label><input name="name" required placeholder="Doble piso 56"></div><div><label>Pisos</label><select name="floors"><option>1</option><option>2</option></select></div><div><label>Total de asientos por piso</label><input type="number" name="total_seats" value="40" min="10" max="70" required></div><div><label>Asientos por fila</label><select name="cols"><option>3</option><option selected>4</option><option>5</option></select></div><div><label>Asientos a la izquierda del pasillo</label><input type="number" name="aisle" value="2" min="1" max="4"></div><div><label>Filas VIP al frente (piso 1)</label><input type="number" name="vip_rows" value="2" min="0"></div><div><label><input type="checkbox" name="has_bathroom" value="1" style="width:auto"> Tiene baño (quita los 2 últimos asientos)</label></div></div><button class="btn mt">Generar vista previa</button></form><div id="tplPrev"></div>`, { wide: true });
App.A.tplGen = async (f) => {
  const o = formObj(f), r = await api('/coop/seat-templates/generate', { method: 'POST', body: { floors: +o.floors, total_seats: +o.total_seats, cols: +o.cols, aisle: +o.aisle, vip_rows: +o.vip_rows, has_bathroom: !!o.has_bathroom } });
  window.__tplNew = { name: o.name, layout: r.layout, has_bathroom: o.has_bathroom ? 1 : 0 };
  const first = r.layout[0] ? r.layout[0].label : '-', last = r.layout.length ? r.layout[r.layout.length - 1].label : '-';
  paint($('#tplPrev'), html`<div class="center mt">${seatMapHtml(layoutSeats(r.layout).map((s) => ({ ...s, status: 'libre' })), new Set(), !!o.has_bathroom)}${crewNote}<p><b>${r.layout.length} asientos vendibles</b> (del ${first} al ${last})</p><button class="btn ok" data-act="tplSave">Guardar plantilla</button></div>`);
};
App.A.tplSave = (el) => guard(el, async () => { await api('/coop/seat-templates', { method: 'POST', body: { name: window.__tplNew.name, layout: window.__tplNew.layout, has_bathroom: window.__tplNew.has_bathroom } }); closeModal(); toast('Plantilla guardada', 'ok'); tplRender(); });

/* ---------- Personal ---------- */
route('/coop/staff', async () => {
  paint(view(), html`<h1>Personal</h1><div id="crud_staff"></div>`);
  await crudRender($('#crud_staff'), {
    key: 'staff', title: '', url: '/coop/users', single: 'usuario', newLabel: 'Nuevo usuario', wide: true,
    load: async () => ({ offices: await api('/coop/offices') }),
    cols: [['Nombre', (r) => html`<b>${r.nombres} ${r.apellidos}</b><div class="small muted">${r.email}</div>`], ['Rol', (r) => roleName(r)], ['Licencia', (r) => (r.role === 'BUS' && r.license ? `${r.license} (${r.license_expires || '—'})` : '—')], ['Activo', (r) => yesno(r.active)]],
    extra: (r) => html`<button class="btn sm sec" data-act="resetPass" data-id="${r.id}">Clave</button> `,
    fields: (c) => [{ name: 'nombres', label: 'Nombres', required: true }, { name: 'apellidos', label: 'Apellidos', required: true }, { name: 'email', label: 'Correo', type: 'email', required: true }, { name: 'cedula', label: 'Cédula', maxlength: 10 }, { name: 'phone', label: 'Celular' },
      { name: 'role', label: 'Rol', type: 'select', options: [['BUS', 'Bus'], ['COOP_ADMIN', 'Cooperativa']] },
      { name: 'license', label: 'N.º de licencia (si conduce)' }, { name: 'license_expires', label: 'Vence licencia', type: 'date' }, { name: 'active', label: 'Activo', type: 'checkbox', def: 1 }],
  });
}, CO);
App.A.resetPass = async (el) => { if (!(await confirmBox('Restablecer contraseña', 'Se generará una contraseña temporal nueva.', 'Restablecer'))) return; try { const r = await api(`/coop/users/${el.dataset.id}/reset-password`, { method: 'POST' }); modal('Contraseña temporal', html`<div class="alert ok mono" style="font-size:1.4rem;text-align:center">${r.temp_password}</div>`); } catch (e) { toast(e.message, 'err'); } };

/* ---------- Configuración operativa ---------- */
route('/coop/setup', async (p, q) => {
  const tab = q.tab || 'offices';
  paint(view(), html`<h1>Oficinas, bancos y perfil</h1><div class="tabs">${[['offices', 'Oficinas'], ['banks', 'Cuentas bancarias'], ['types', 'Tipos de asiento'], ['profile', 'Perfil y logo']].map(([k, l]) => html`<a class="${tab === k ? 'on' : ''}" href="#/coop/setup?tab=${k}">${l}</a>`)}</div><div id="crud_${tab}"></div>`);
  const box = $('#crud_' + tab);
  if (tab === 'offices') return crudRender(box, { key: 'offices', title: 'Oficinas', url: '/coop/offices', single: 'oficina', newLabel: 'Nueva oficina', load: async () => ({ terms: await api('/coop/terminals') }), cols: [['Nombre', (r) => html`<b>${r.name}</b>`], ['Terminal', (r, c) => (c.terms.find((t) => t.id === r.terminal_id) || {}).name || '—']], fields: (c) => [{ name: 'name', label: 'Nombre', required: true }, { name: 'terminal_id', label: 'Terminal', type: 'select', num: true, empty: '—', options: c.terms.map((t) => [t.id, `${t.city} · ${t.name}`]) }] });
  if (tab === 'banks') return crudRender(box, { key: 'banks', title: 'Cuentas bancarias para transferencias', url: '/coop/bank-accounts', single: 'cuenta', newLabel: 'Nueva cuenta', cols: [['Banco', (r) => html`<b>${r.bank}</b>`], ['Tipo', (r) => r.type], ['Número', (r) => html`<span class="mono">${r.number}</span>`], ['Titular', (r) => r.holder], ['RUC / CI', (r) => r.holder_id || '—'], ['Activa', (r) => yesno(r.active)]], fields: [{ name: 'bank', label: 'Banco', required: true }, { name: 'type', label: 'Tipo', type: 'select', options: [['Ahorros', 'Ahorros'], ['Corriente', 'Corriente']] }, { name: 'number', label: 'N.º de cuenta', required: true, pattern: '[0-9]{6,20}', title: 'Solo dígitos, de 6 a 20' }, { name: 'holder', label: 'Titular', required: true }, { name: 'holder_id', label: 'RUC / CI del titular' }, { name: 'active', label: 'Activa', type: 'checkbox', def: 1 }] });
  if (tab === 'types') return crudRender(box, { key: 'types', title: 'Tipos de asiento y recargo', url: '/coop/seat-types', single: 'tipo', newLabel: 'Nuevo tipo', cols: [['Nombre', (r) => html`<b>${r.name}</b>`], ['Factor sobre la tarifa', (r) => r.factor_pct + '%'], ['Descripción', (r) => r.description || '—']], fields: [{ name: 'name', label: 'Nombre', required: true }, { name: 'factor_pct', label: 'Factor (% de la tarifa base)', type: 'number', def: 100, min: 10, max: 500 }, { name: 'description', label: 'Descripción', full: true }] });
  const pr = await api('/coop/profile');
  const logoBox = html`<div style="flex:0 0 210px;text-align:center"><label>Logo</label><div class="mt">${coopLogo(pr.logo, pr.short_name || pr.name, pr.color, 150)}</div>${canWrite() ? html`<input type="file" id="coopLogo" accept="image/png,image/jpeg,image/webp" class="mt" style="max-width:210px"><button class="btn sec sm mt" data-act="uploadLogo" data-url="/coop/logo">Subir logo</button>` : ''}<p class="small muted">Se muestra en el panel, en las rutas destacadas y en los boletos.</p></div>`;
  paint(box, html`<div class="card"><div style="display:flex;flex-wrap:wrap-reverse;gap:20px;align-items:flex-end"><form data-submit="saveCoop" style="flex:1 1 420px;min-width:0"><div class="frm"><div class="full"><label>Razón social</label><input name="name" value="${pr.name}" readonly title="Solo el Administrador de la plataforma la cambia"></div><div><label>Nombre corto</label><input name="short_name" value="${pr.short_name || ''}"></div><div><label>RUC</label><input name="ruc" value="${pr.ruc || ''}" readonly title="Solo el Administrador de la plataforma lo cambia"></div><p class="full small muted" style="margin:0">La razón social y el RUC solo los cambia el Administrador de la plataforma.</p><div><label>Teléfono</label><input name="phone" value="${pr.phone || ''}"></div><div><label>Correo</label><input type="email" name="email" value="${pr.email || ''}"></div><div class="full"><label>Dirección</label><input name="address" value="${pr.address || ''}"></div><div><label>Color principal</label><input type="color" name="color" value="${pr.color}"></div><div><label>Color secundario</label><input type="color" name="secondary_color" value="${pr.secondary_color || '#F2B705'}"></div>
      <div><label>WhatsApp</label><input name="whatsapp" value="${pr.whatsapp || ''}"></div><div><label>Facebook</label><input name="facebook" value="${pr.facebook || ''}" placeholder="https://facebook.com/..."></div><div><label>Instagram</label><input name="instagram" value="${pr.instagram || ''}"></div><div><label>TikTok</label><input name="tiktok" value="${pr.tiktok || ''}"></div><div><label>Correo de soporte</label><input type="email" name="support_email" value="${pr.support_email || ''}"></div><div><label>Teléfono de soporte</label><input name="support_phone" value="${pr.support_phone || ''}"></div></div>${canWrite() ? html`<button class="btn mt">Guardar</button>` : ''}</form>${logoBox}</div></div>`);
}, CO);
App.A.saveCoop = (f) => guard($('button', f), async () => { await api('/coop/profile', { method: 'PUT', body: formObj(f) }); toast('Perfil actualizado', 'ok'); });
App.A.uploadLogo = (el) => guard(el, async () => { const inp = $('#coopLogo') || $('#siteLogo'), fd = new FormData(); if (!inp.files[0]) return toast('Elige una imagen', 'err'); fd.append('file', inp.files[0]); const r = await api(el.dataset.url, { method: 'POST', form: fd });
  if (el.dataset.url === '/coop/logo' && App.user.coop && r) App.user.coop.logo = r.logo; // el panel lateral muestra el logo nuevo sin volver a ingresar
  shellKey = ''; toast('Logo actualizado', 'ok'); dispatch(); });

/* ---------- Reportes ---------- */
route('/coop/reports', async (p, q) => {
  const to = q.to || todayStr(), from = q.from || addD(to, -29), r = await api(`/coop/reports/sales?from=${from}&to=${to}`);
  paint(view(), html`<div class="row spread"><h1>Reportes de ventas</h1><form class="row" data-submit="repRange"><input type="date" name="from" value="${from}" style="width:auto"><input type="date" name="to" value="${to}" style="width:auto"><button class="btn sm">Aplicar</button><a class="btn sm sec" href="${withToken(`/coop/reports/sales?from=${from}&to=${to}&format=csv`)}">⬇ CSV</a></form></div>
    <div class="grid g4 mb"><div class="card kpi"><span>Ingresos</span><b>${money(r.totals.revenue)}</b></div><div class="card kpi"><span>Boletos</span><b>${r.totals.tickets}</b></div><div class="card kpi"><span>Descuentos otorgados</span><b>${money(r.totals.discounts)}</b></div><div class="card kpi"><span>Ocupación · No-show</span><b>${r.occupancy == null ? '—' : r.occupancy + '%'}</b><span>${r.no_show} no se presentaron</span></div></div>
    <div class="grid g2"><div class="card"><h3>Por día</h3>${r.by_day.length ? bars(r.by_day.slice(-20), 'day', 'revenue') : empty('Sin datos')}</div><div class="card"><h3>Por ruta</h3>${r.by_route.length ? bars(r.by_route, 'route', 'revenue') : empty('Sin datos')}</div>
    <div class="card"><h3>Por canal</h3>${bars(r.by_channel, 'channel', 'revenue')}<h3 class="mt">Por método de pago</h3>${bars(r.by_method, 'method', 'revenue')}</div><div class="card"><h3>Por oficina</h3>${bars(r.by_office, 'office', 'revenue')}<h3 class="mt">Por categoría de pasajero</h3>${bars(r.by_category, 'category', 'tickets', (x) => x)}</div></div>`);
}, CO);
App.A.repRange = (f) => { const o = formObj(f); go(`/coop/reports?from=${o.from}&to=${o.to}`); };

/* ---------- Auditoría de la cooperativa ---------- */
route('/coop/audit', async (p, q) => {
  const tab = q.tab || 'audit', rows = await api(tab === 'audit' ? '/coop/audit' : '/coop/incidents');
  paint(view(), html`<h1>Auditoría e incidencias</h1><div class="tabs"><a class="${tab === 'audit' ? 'on' : ''}" href="#/coop/audit?tab=audit">Bitácora de acciones</a><a class="${tab === 'inc' ? 'on' : ''}" href="#/coop/audit?tab=inc">Incidencias en ruta</a></div>
    <div class="card">${rows.length ? (tab === 'audit' ? tbl(['Fecha', 'Usuario', 'Acción', 'Entidad', 'Detalle'], rows.map((a) => html`<tr><td class="nowrap">${a.created_at}</td><td>${a.user_email || '—'}</td><td><span class="chip">${a.action}</span></td><td>${a.entity || ''} ${a.entity_id || ''}</td><td class="small mono">${(a.after || '').slice(0, 90)}</td></tr>`)) : tbl(['Fecha', 'Viaje', 'Bus', 'Tipo', 'Detalle'], rows.map((i) => html`<tr><td class="nowrap">${i.created_at}</td><td>${i.date}</td><td>${i.bus_number}</td><td><span class="chip warn">${i.kind}</span></td><td>${i.detail || ''}</td></tr>`))) : empty('Sin registros.')}</div>`);
}, CO);
