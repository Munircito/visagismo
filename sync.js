// Sincronización con Supabase: el celular y el PC comparten clientes y fotos.
// La app sigue funcionando sin conexión: guarda primero en el equipo y sube cuando puede.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const SB_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
let sb = null, cargando = null;

export const configurada = () => !!(SUPABASE_URL && SUPABASE_KEY);

async function cliente() {
  if (!configurada()) return null;
  if (sb) return sb;
  if (!cargando) cargando = import(SB_URL).then(m => {
    sb = m.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    return sb;
  }).catch(e => { cargando = null; throw e; });
  return cargando;
}

export async function usuario() {
  const c = await cliente(); if (!c) return null;
  const { data } = await c.auth.getSession();
  return data.session ? data.session.user : null;
}
export async function alCambiarSesion(fn) {
  const c = await cliente(); if (!c) return;
  // Importante: no llamar a Supabase dentro del aviso (bloquea el inicio de sesión). Se difiere al siguiente ciclo.
  c.auth.onAuthStateChange((evento, s) => { setTimeout(() => fn(s ? s.user : null, evento), 0); });
}
// Registro de invitado (cuenta propia del cliente) y entrada inmediata
export async function registrar(nombre, email, clave, web = '') {
  const r = await fetch('/api/registro', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nombre, email, clave, web }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'No se pudo crear la cuenta.');
  await entrar(email, clave);
}
// Estadísticas: registrar un evento (visitas, clics, etc.) y leer el panel (solo super/admin)
export async function evento(tipo, extra = {}) {
  try { const c = await cliente(); if (!c) return; await c.from('eventos').insert({ tipo, ...extra }); } catch (e) { /* no molestar */ }
}
export async function panel(dias) {
  const c = await cliente(); if (!c) throw new Error('Sin conexión');
  const { data, error } = await c.rpc('panel', { dias });
  if (error) throw new Error(traducir(error.message));
  return data;
}
export async function usoIA() {
  const c = await cliente(); if (!c) throw new Error('Sin conexión');
  const { data, error } = await c.rpc('uso_ia');
  if (error) throw new Error(traducir(error.message));
  return data;
}
export async function recuperarClave(email) {
  const c = await cliente();
  const { error } = await c.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
  if (error) throw new Error(traducir(error.message));
}
export async function cambiarClave(nueva) {
  const c = await cliente();
  const { error } = await c.auth.updateUser({ password: nueva });
  if (error) throw new Error(traducir(error.message));
}
export async function token() {
  const c = await cliente(); if (!c) return null;
  const { data } = await c.auth.getSession();
  return data.session ? data.session.access_token : null;
}
// Perfil del equipo (rol) del usuario actual: null si no es miembro
export async function miPerfil() {
  const c = await cliente(); const u = await usuario(); if (!c || !u) return null;
  const { data, error } = await c.from('perfiles').select('id,email,nombre,rol,activo,cliente_clave').eq('id', u.id).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}
export async function equipo() {
  const c = await cliente();
  const { data, error } = await c.from('perfiles').select('id,email,nombre,rol,activo,creado,cliente_clave').order('creado');
  if (error) throw new Error(error.message);
  return data || [];
}
export async function cambiarNombre(nombre) {
  const c = await cliente(); const u = await usuario();
  const { error } = await c.from('perfiles').update({ nombre }).eq('id', u.id);
  if (error) throw new Error(error.message);
}
// Llama a una función del servidor (/api/...) con la sesión actual
export async function api(ruta, cuerpo) {
  const t = await token();
  const r = await fetch(ruta, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: JSON.stringify(cuerpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error || ('Error ' + r.status)); e.status = r.status; throw e; }
  return j;
}
export async function entrar(email, clave) {
  const c = await cliente();
  const { data, error } = await c.auth.signInWithPassword({ email, password: clave });
  if (error) throw new Error(traducir(error.message));
  return data.user;
}
export async function crearCuenta(email, clave) {
  const c = await cliente();
  const { data, error } = await c.auth.signUp({ email, password: clave, options: { emailRedirectTo: location.origin } });
  if (error) throw new Error(traducir(error.message));
  return { user: data.user, confirmar: !data.session };
}
export async function salir() { const c = await cliente(); if (c) await c.auth.signOut(); }

function traducir(m) {
  if (/invalid login/i.test(m)) return 'Correo o clave incorrectos. Si no tienes cuenta, pídela al administrador.';
  if (/same.*password|different from the old/i.test(m)) return 'La clave nueva debe ser distinta de la anterior.';
  if (/rate limit|too many/i.test(m)) return 'Demasiados intentos. Espera unos minutos.';
  if (/email not confirmed/i.test(m)) return 'Falta confirmar el correo: revisa tu bandeja de entrada.';
  if (/already registered/i.test(m)) return 'Ese correo ya tiene cuenta: usa Entrar.';
  if (/at least 6/i.test(m)) return 'La clave debe tener al menos 6 caracteres.';
  return m;
}

const claveUltima = uid => 'vis-sync-' + uid;
const sinFotos = r => { const { fotos, sync, remoto, ...resto } = r; return resto; };

// BD: { todos(), guardar(r), borrar(id) }. Devuelve { subidos, bajados }.
export async function sincronizar(BD, progreso = () => {}, { soloBajar = false } = {}) {
  const c = await cliente(); if (!c) throw new Error('Sincronización no configurada');
  const u = await usuario(); if (!u) throw new Error('Inicia sesión para sincronizar');
  const uid = u.id;
  let subidos = 0, bajados = 0;

  // 1) Subir lo que cambió en este equipo
  const locales = await BD.todos();
  const pendientes = soloBajar ? [] : locales.filter(r => r.sync !== true);
  for (const r of pendientes) {
    progreso(`Subiendo ${++subidos} de ${pendientes.length}…`);
    const rutas = {};
    if (r.borrado) {
      const viejas = Object.values(r.rutas || {});
      if (viejas.length) await c.storage.from('fotos').remove(viejas);
    } else {
      for (const [v, blob] of Object.entries(r.fotos || {})) {
        if (!blob) continue;
        const ruta = `analisis/${r.id}/${v}.jpg`;
        const { error } = await c.storage.from('fotos').upload(ruta, blob, { upsert: true, contentType: 'image/jpeg' });
        if (error) throw new Error('No se pudo subir una foto: ' + error.message);
        rutas[v] = ruta;
      }
    }
    const { error } = await c.from('analisis').upsert({
      id: r.id, datos: sinFotos(r), fotos: rutas,
      actualizado: r.actualizado || r.fecha || new Date().toISOString(), borrado: !!r.borrado,
    }, { onConflict: 'id' });
    if (error) throw new Error('No se pudo subir un análisis: ' + error.message);
    if (r.borrado) await BD.borrar(r.id);
    else await BD.guardar({ ...r, sync: true, remoto: true, rutas });
  }

  // 2) Bajar lo que cambió en otros equipos
  let desde = null;
  try { desde = localStorage.getItem(claveUltima(uid)); } catch (e) { /* sin almacenamiento */ }
  let q = c.from('analisis').select('id,datos,fotos,actualizado,borrado,modificado').order('modificado', { ascending: true }).limit(1000);
  if (desde) q = q.gte('modificado', desde);
  const { data: filas, error } = await q;
  if (error) throw new Error('No se pudo leer la nube: ' + error.message);
  const porId = new Map((await BD.todos()).map(r => [r.id, r]));
  let ultima = desde;
  for (const f of filas || []) {
    ultima = f.modificado;
    const loc = porId.get(f.id);
    if (f.borrado) { if (loc) await BD.borrar(f.id); continue; }
    if (loc && loc.sync === true && loc.actualizado === f.actualizado) continue; // ya está al día
    if (loc && loc.sync !== true && (loc.actualizado || '') > f.actualizado) continue; // el cambio local es más nuevo
    progreso(`Descargando ${++bajados}…`);
    const fotos = {};
    for (const [v, ruta] of Object.entries(f.fotos || {})) {
      const { data: blob, error: e2 } = await c.storage.from('fotos').download(ruta);
      if (!e2 && blob) fotos[v] = blob;
    }
    await BD.guardar({ ...f.datos, id: f.id, fotos, rutas: f.fotos || {}, sync: true, remoto: true });
  }
  if (ultima) try { localStorage.setItem(claveUltima(uid), ultima); } catch (e) { /* nada */ }
  return { subidos, bajados };
}
