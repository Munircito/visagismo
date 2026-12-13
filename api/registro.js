// Registro público de invitados: cualquier persona puede crear su cuenta para ver su propio análisis.
// El rol se fija aquí en el servidor ("invitado"); un invitado solo ve y guarda sus propios análisis.
const { responder, sb, leerJSON } = require('./_comun');

const MAX_POR_HORA = 40;   // freno simple contra registros masivos

module.exports = async (req, res) => {
  if (req.method !== 'POST') return responder(res, 405, { error: 'Método no permitido.' });
  try {
    const b = await leerJSON(req);
    if (b.web) return responder(res, 200, { ok: true });   // trampa para robots (campo oculto)
    const nombre = String(b.nombre || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const email = String(b.email || '').trim().toLowerCase();
    const clave = String(b.clave || '');
    if (nombre.length < 2) return responder(res, 400, { error: 'Escribe tu nombre.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return responder(res, 400, { error: 'Revisa el correo.' });
    if (clave.length < 8) return responder(res, 400, { error: 'La clave debe tener al menos 8 caracteres.' });

    const hace1h = new Date(Date.now() - 3600e3).toISOString();
    const recientes = await sb(`/rest/v1/perfiles?rol=eq.invitado&creado=gte.${encodeURIComponent(hace1h)}&select=id`);
    if (recientes && recientes.length >= MAX_POR_HORA) return responder(res, 429, { error: 'Hay muchos registros en este momento. Intenta en un rato.' });

    let u;
    try {
      u = await sb('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password: clave, email_confirm: true, user_metadata: { nombre } }) });
    } catch (e) {
      if (e.status === 422 || /already|registered|exists/i.test(e.message)) return responder(res, 409, { error: 'Ese correo ya tiene cuenta. Toca "Entrar" y usa tu clave.' });
      throw e;
    }
    await sb('/rest/v1/perfiles', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ id: u.id, email, nombre, rol: 'invitado', activo: true }) });
    return responder(res, 200, { ok: true });
  } catch (e) {
    return responder(res, e.status && e.status < 600 ? e.status : 500, { error: e.message || 'Error' });
  }
};
