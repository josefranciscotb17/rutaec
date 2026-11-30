/** Recorre las rutas registradas en los routers de Express (HU-44). Devuelve ['GET /api/coop/buses', ...]. */
const fs = require('fs'), path = require('path');
function listRoutes() {
  const dir = path.join(__dirname, '..', 'server', 'routes'), out = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js')).sort()) {
    const router = require(path.join(dir, f)), prefix = f === 'auth.js' ? '/api/auth' : '/api';
    for (const layer of router.stack || []) {
      if (!layer.route) continue;
      for (const m of Object.keys(layer.route.methods)) out.push(`${m.toUpperCase()} ${prefix}${layer.route.path}`);
    }
  }
  return [...new Set(out)].sort();
}
module.exports = { listRoutes, ROLES: ['ANON', 'CLIENT', 'OFFICE', 'BUS', 'COOP_ADMIN', 'SUPERADMIN'] };

/** Prueba una ruta con un token y dice si el rol pasa la autorización (todo lo que no sea 401 ni 403). */
async function probe(api, route, token) {
  const [method, raw] = route.split(' ');
  const url = raw.replace(/:[a-zA-Z_]+/g, '999999');
  const r = await api(method, url, { token, body: method === 'GET' ? undefined : {} });
  return { status: r.status, allowed: r.status !== 401 && r.status !== 403 };
}
module.exports.probe = probe;
