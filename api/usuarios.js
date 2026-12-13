// Gestión del equipo: crear usuarios, cambiar rol, activar/desactivar, resetear clave, borrar.
// Equipo: solo super y admin. Cuentas de cliente: cualquier miembro del equipo (también barberos).
// Nadie puede tocar al superusuario salvo él mismo (su clave la cambia desde la app).
const { responder, sb, miembro, leerJSON } = require('./_comun');

const ROLES_ASIGNABLES = ['admin', 'barbero'];
const esJefe = yo => yo.rol === 'super' || yo.rol === 'admin';

async function perfilDe(id) {
  const f = await sb(`/rest/v1/perfiles?id=eq.${encodeURIComponent(id)}&select=id,rol,email`);
  if (!f || !f[0]) { const e = new Error('Usuario no encontrado.'); e.status = 404; throw e; }
  return f[0];
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return responder(res, 405, { error: 'Usa POST' });
  try {
    const yo = await miembro(req, ['super', 'admin', 'barbero']);
    const b = await leerJSON(req);
    const accion = b.accion;

    if (accion === 'crear') {
      const email = String(b.email || '').trim().toLowerCase();
      const nombre = String(b.nombre || '').trim().slice(0, 80);
      const rol = String(b.rol || 'barbero');
      const clave = String(b.clave || '');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return responder(res, 400, { error: 'Correo inválido.' });
      const clienteClave = String(b.cliente_clave || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 120);
      if (rol === 'cliente') { if (!clienteClave) return responder(res, 400, { error: 'Falta el cliente.' }); }
      else if (!ROLES_ASIGNABLES.includes(rol)) return responder(res, 400, { error: 'Rol inválido.' });
      else if (!esJefe(yo)) return responder(res, 403, { error: 'Solo un administrador puede crear usuarios del equipo.' });
      if (clave.length < 8) return responder(res, 400, { error: 'La clave temporal debe tener al menos 8 caracteres.' });
      const u = await sb('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password: clave, email_confirm: true, user_metadata: { nombre } }) });
      await sb('/rest/v1/perfiles', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ id: u.id, email, nombre, rol, activo: true, cliente_clave: rol === 'cliente' ? clienteClave : null }) });
      return responder(res, 200, { ok: true, id: u.id });
    }

    const id = String(b.id || '');
    if (!id) return responder(res, 400, { error: 'Falta el usuario.' });
    const otro = await perfilDe(id);
    if (otro.rol === 'super') return responder(res, 403, { error: 'El superusuario no se puede modificar desde aquí.' });
    if (id === yo.id && accion !== 'clave') return responder(res, 400, { error: 'No puedes cambiar tu propio rol ni desactivarte.' });
    const externo = otro.rol === 'cliente' || otro.rol === 'invitado';
    if (!esJefe(yo) && !externo) return responder(res, 403, { error: 'No tienes permiso para esto.' });
    if (accion === 'rol' && externo) return responder(res, 400, { error: 'Una cuenta de cliente o invitado no puede pasar al equipo desde aquí.' });

    if (accion === 'rol') {
      if (!ROLES_ASIGNABLES.includes(b.rol)) return responder(res, 400, { error: 'Rol inválido.' });
      await sb(`/rest/v1/perfiles?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ rol: b.rol }) });
      return responder(res, 200, { ok: true });
    }
    if (accion === 'activo') {
      const activo = !!b.activo;
      await sb(`/rest/v1/perfiles?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ activo }) });
      await sb(`/auth/v1/admin/users/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ ban_duration: activo ? 'none' : '876000h' }) });
      return responder(res, 200, { ok: true });
    }
    if (accion === 'clave') {
      const clave = String(b.clave || '');
      if (clave.length < 8) return responder(res, 400, { error: 'La clave debe tener al menos 8 caracteres.' });
      await sb(`/auth/v1/admin/users/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ password: clave }) });
      return responder(res, 200, { ok: true });
    }
    if (accion === 'borrar') {
      await sb(`/auth/v1/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
      return responder(res, 200, { ok: true });
    }
    return responder(res, 400, { error: 'Acción desconocida.' });
  } catch (e) {
    let msg = e.message || 'Error';
    if (/already.*registered|already exists/i.test(msg)) msg = 'Ese correo ya tiene una cuenta.';
    return responder(res, e.status && e.status < 600 ? e.status : 500, { error: msg });
  }
};
