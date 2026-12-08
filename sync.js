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
  c.auth.onAuthStateChange((_e, s) => fn(s ? s.user : null));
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
  if (/invalid login/i.test(m)) return 'Correo o clave incorrectos. Si es tu primera vez, toca Crear cuenta.';
  if (/email not confirmed/i.test(m)) return 'Falta confirmar el correo: revisa tu bandeja de entrada.';
  if (/already registered/i.test(m)) return 'Ese correo ya tiene cuenta: usa Entrar.';
  if (/at least 6/i.test(m)) return 'La clave debe tener al menos 6 caracteres.';
  return m;
}

const claveUltima = uid => 'vis-sync-' + uid;
const sinFotos = r => { const { fotos, sync, remoto, ...resto } = r; return resto; };

// BD: { todos(), guardar(r), borrar(id) }. Devuelve { subidos, bajados }.
export async function sincronizar(BD, progreso = () => {}) {
  const c = await cliente(); if (!c) throw new Error('Sincronización no configurada');
  const u = await usuario(); if (!u) throw new Error('Inicia sesión para sincronizar');
  const uid = u.id;
  let subidos = 0, bajados = 0;

  // 1) Subir lo que cambió en este equipo
  const locales = await BD.todos();
  const pendientes = locales.filter(r => r.sync !== true);
  for (const r of pendientes) {
    progreso(`Subiendo ${++subidos} de ${pendientes.length}…`);
    const rutas = {};
    if (r.borrado) {
      const viejas = Object.values(r.rutas || {});
      if (viejas.length) await c.storage.from('fotos').remove(viejas);
    } else {
      for (const [v, blob] of Object.entries(r.fotos || {})) {
        if (!blob) continue;
        const ruta = `${uid}/${r.id}/${v}.jpg`;
        const { error } = await c.storage.from('fotos').upload(ruta, blob, { upsert: true, contentType: 'image/jpeg' });
        if (error) throw new Error('No se pudo subir una foto: ' + error.message);
        rutas[v] = ruta;
      }
    }
    const { error } = await c.from('analisis').upsert({
      owner: uid, id: r.id, datos: sinFotos(r), fotos: rutas,
      actualizado: r.actualizado || r.fecha || new Date().toISOString(), borrado: !!r.borrado,
    }, { onConflict: 'owner,id' });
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
