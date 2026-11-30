// Genera tests/authz-matrix.json probando cada ruta con cada rol (HU-44). Uso: npm run test:authz-matrix y revisa el diff antes de confirmar.
const path = require('path'), R = path.join(__dirname, '..');

const { boot, stop, api, login } = require(path.join(R, 'tests/helpers'));
const { listRoutes, probe, ROLES } = require(path.join(R, 'tests/authz-routes'));
const ACC = { CLIENT: 'cliente@rutaec.test', OFFICE: 'oficina.andina@rutaec.test', BUS: 'chofer1.andina@rutaec.test', COOP_ADMIN: 'gerente.andina@rutaec.test', SUPERADMIN: 'admin@rutaec.test' };
(async () => {
  await boot();
  const tok = { ANON: null }; for (const [r, e] of Object.entries(ACC)) tok[r] = await login(e);
  const m = {};
  for (const route of listRoutes()) {
    if (/\/auth\/(login|register|forgot|reset)/.test(route)) { m[route] = '*'; continue; }
    const ok = []; for (const role of ROLES) if ((await probe(api, route, tok[role])).allowed) ok.push(role);
    m[route] = ok.length === ROLES.length ? '*' : ok;
  }
  require('fs').writeFileSync(path.join(R, 'tests/authz-matrix.json'), JSON.stringify(m, null, 1) + '\n');
  await stop(); console.log('rutas', Object.keys(m).length);
})();
