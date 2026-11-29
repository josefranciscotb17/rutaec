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
