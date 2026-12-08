// Utilidades compartidas por las funciones del servidor (Vercel). No es un endpoint.
const SB_URL = process.env.SUPABASE_URL;
const SB_SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;

function responder(res, status, datos) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(datos));
}

async function sb(ruta, opciones = {}) {
  const r = await fetch(SB_URL + ruta, {
    ...opciones,
    headers: { apikey: SB_SERVICE, Authorization: 'Bearer ' + SB_SERVICE, 'Content-Type': 'application/json', ...(opciones.headers || {}) },
  });
  const texto = await r.text();
  let cuerpo = null;
  try { cuerpo = texto ? JSON.parse(texto) : null; } catch (e) { cuerpo = texto; }
  if (!r.ok) {
    const msg = (cuerpo && (cuerpo.msg || cuerpo.message || cuerpo.error_description || cuerpo.error)) || ('HTTP ' + r.status);
    const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    err.status = r.status;
    throw err;
  }
  return cuerpo;
}

// Verifica el token del usuario y devuelve { id, email, rol } o lanza 401/403
async function miembro(req, rolesPermitidos) {
  if (!SB_URL || !SB_SERVICE) { const e = new Error('Falta configurar el servidor (variables de Supabase).'); e.status = 500; throw e; }
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) { const e = new Error('Inicia sesión.'); e.status = 401; throw e; }
  const r = await fetch(SB_URL + '/auth/v1/user', { headers: { apikey: SB_SERVICE, Authorization: 'Bearer ' + token } });
  if (!r.ok) { const e = new Error('La sesión expiró. Vuelve a entrar.'); e.status = 401; throw e; }
  const u = await r.json();
  const filas = await sb(`/rest/v1/perfiles?id=eq.${encodeURIComponent(u.id)}&select=rol,activo`);
  const p = filas && filas[0];
  if (!p || !p.activo) { const e = new Error('Tu cuenta no tiene acceso al equipo.'); e.status = 403; throw e; }
  if (rolesPermitidos && !rolesPermitidos.includes(p.rol)) { const e = new Error('No tienes permiso para esto.'); e.status = 403; throw e; }
  return { id: u.id, email: u.email, rol: p.rol };
}

async function leerJSON(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const partes = [];
  for await (const c of req) partes.push(c);
  return JSON.parse(Buffer.concat(partes).toString('utf8') || '{}');
}

module.exports = { responder, sb, miembro, leerJSON };
