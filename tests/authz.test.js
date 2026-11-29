// Matriz de autorización automatizada (HU-44): cada ruta registrada × cada rol contra tests/authz-matrix.json.
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, stop, api, login } = require('./helpers');
const { listRoutes, probe, ROLES } = require('./authz-routes');
const MATRIX = require('./authz-matrix.json');
const ACC = { CLIENT: 'cliente@rutaec.test', OFFICE: 'oficina.andina@rutaec.test', BUS: 'chofer1.andina@rutaec.test', COOP_ADMIN: 'gerente.andina@rutaec.test', SUPERADMIN: 'admin@rutaec.test' };

test.before(boot);
test.after(stop);

test('toda ruta registrada declara sus permisos en la matriz', () => {
  const missing = listRoutes().filter((r) => !(r in MATRIX));
  assert.deepEqual(missing, [], 'Rutas nuevas sin permisos declarados en tests/authz-matrix.json (npm run test:authz-matrix)');
});

test('los dominios no se cruzan: /admin solo Administrador, /coop solo Cooperativa, /driver solo Bus', () => {
  for (const [route, roles] of Object.entries(MATRIX)) {
    const p = route.split(' ')[1];
    if (p.startsWith('/api/admin/')) assert.deepEqual(roles, ['SUPERADMIN'], route);
    if (p.startsWith('/api/coop/')) assert.deepEqual(roles, ['COOP_ADMIN'], route);
    if (p.startsWith('/api/driver/')) assert.deepEqual(roles, ['BUS'], route);
    if (p.startsWith('/api/office/')) assert.deepEqual([...roles].sort(), ['COOP_ADMIN', 'OFFICE'], route);
  }
});

test('cada rol recibe exactamente los permisos declarados', async () => {
  const tok = { ANON: null }; for (const [r, e] of Object.entries(ACC)) tok[r] = await login(e);
  const fails = [];
  for (const route of listRoutes()) {
    const want = MATRIX[route]; if (want === '*') continue; // rutas públicas
    for (const role of ROLES) {
      const { status, allowed } = await probe(api, route, tok[role]);
      if (allowed !== want.includes(role)) fails.push(`${route} · ${role}: ${status} (esperado ${want.includes(role) ? 'permitido' : '401/403'})`);
    }
  }
  assert.deepEqual(fails, []);
});
