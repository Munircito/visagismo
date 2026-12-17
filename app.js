// Estudio Dueik — interfaz, cámara en vivo, MediaPipe en el celular y almacenamiento local.
import {
  VISTAS, OPC, CLASE, plantilla, grosorPelo, medir, fichaTexto, FACE, SKULL,
  frontalDesde, perfilDesde, cenitalDesde, mascara, region, sentidoPerfil, plantillaPerfil, coberturaPelo, densidadDe, CORTES, sugerenciasCorte, recRostro, recCraneo,
} from './medidas.js';
import * as Nube from './sync.js';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LADO_FOTO = 1280, LADO_ANALISIS = 640;

// ===================== Almacenamiento local (IndexedDB) =====================
const BD = {
  db: null,
  abrir() {
    return new Promise((ok, ko) => {
      const r = indexedDB.open('visagismo', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('analisis', { keyPath: 'id' });
      r.onsuccess = () => { this.db = r.result; ok(); };
      r.onerror = () => ko(r.error);
    });
  },
  tx(modo, fn) {
    return new Promise((ok, ko) => {
      const t = this.db.transaction('analisis', modo), s = t.objectStore('analisis');
      const req = fn(s);
      t.oncomplete = () => ok(req && req.result);
      t.onerror = () => ko(t.error);
    });
  },
  todos() { return this.tx('readonly', s => s.getAll()); },
  guardar(r) { return this.tx('readwrite', s => s.put(r)); },
  borrar(id) { return this.tx('readwrite', s => s.delete(id)); },
};

// ===================== MediaPipe (se descarga la primera vez y queda guardado) =====================
const MP_VER = '0.10.14';
const MP_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}`;
const MODELOS = {
  cara: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  seg: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite',
  pose: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
};
let mpPromesa = null;
function mediapipe() {
  if (!mpPromesa) mpPromesa = (async () => {
    const v = await import(`${MP_URL}/vision_bundle.mjs`);
    const fs = await v.FilesetResolver.forVisionTasks(`${MP_URL}/wasm`);
    const base = m => ({ modelAssetPath: m, delegate: 'CPU' });
    const [cara, seg, pose] = await Promise.all([
      v.FaceLandmarker.createFromOptions(fs, { baseOptions: base(MODELOS.cara), runningMode: 'IMAGE', numFaces: 1 }),
      v.ImageSegmenter.createFromOptions(fs, { baseOptions: base(MODELOS.seg), runningMode: 'IMAGE', outputCategoryMask: true, outputConfidenceMasks: true }),
      v.PoseLandmarker.createFromOptions(fs, { baseOptions: base(MODELOS.pose), runningMode: 'IMAGE', numPoses: 1 }),
    ]);
    return { cara, seg, pose };
  })().catch(e => { mpPromesa = null; throw e; });
  return mpPromesa;
}
function clasesDe(mp, cv) {
  const r = mp.seg.segment(cv), m = r.categoryMask;
  const mw = m.width, mh = m.height, src = m.getAsUint8Array(), w = cv.width, h = cv.height;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) { const sy = Math.min(mh - 1, (y * mh / h) | 0) * mw; for (let x = 0; x < w; x++) out[y * w + x] = src[sy + Math.min(mw - 1, (x * mw / w) | 0)]; }
  if (r.close) r.close();
  return out;
}
// Máscara suave del pelo (0–255) al tamaño W×H, con bordes finos: usa la probabilidad de "pelo", no la clase.
function desenfocarAlfa(a, W, H, rad) {   // caja separable, 2 pasadas ≈ gaussiano
  if (rad < 1) return a;
  const t = new Float32Array(W * H), d = 2 * rad + 1;
  for (let pas = 0; pas < 2; pas++) {
    for (let y = 0; y < H; y++) { let s = 0; const o = y * W;
      for (let x = -rad; x <= rad; x++) s += a[o + Math.min(W - 1, Math.max(0, x))];
      for (let x = 0; x < W; x++) { t[o + x] = s / d; s += a[o + Math.min(W - 1, x + rad + 1)] - a[o + Math.max(0, x - rad)]; } }
    for (let x = 0; x < W; x++) { let s = 0;
      for (let y = -rad; y <= rad; y++) s += t[Math.min(H - 1, Math.max(0, y)) * W + x];
      for (let y = 0; y < H; y++) { a[y * W + x] = s / d; s += t[Math.min(H - 1, y + rad + 1) * W + x] - t[Math.max(0, y - rad) * W + x]; } }
  }
  return a;
}
function mascaraPelo(mp, src, W, H) {
  const cv = lienzoAnalisis(src), r = mp.seg.segment(cv);
  let mw, mh, val;
  const cm = r.confidenceMasks && r.confidenceMasks[CLASE.PELO];
  if (cm) { mw = cm.width; mh = cm.height; const f = cm.getAsFloat32Array(); val = i => f[i]; }
  else { const m = r.categoryMask; mw = m.width; mh = m.height; const u = m.getAsUint8Array(); val = i => (u[i] === CLASE.PELO ? 1 : 0); }
  const c = document.createElement('canvas'); c.width = mw; c.height = mh;
  const g = c.getContext('2d'), id = g.createImageData(mw, mh);
  let hay = 0;
  for (let i = 0; i < mw * mh; i++) {
    const v = Math.min(1, Math.max(0, (val(i) - 0.3) / 0.45)), s = v * v * (3 - 2 * v);   // smoothstep
    id.data[i * 4 + 3] = s * 255; if (s > 0.5) hay++;
  }
  if (r.close) r.close();
  g.putImageData(id, 0, 0);
  const grande = document.createElement('canvas'); grande.width = W; grande.height = H;
  const gg = grande.getContext('2d'); gg.imageSmoothingEnabled = true; gg.imageSmoothingQuality = 'high'; gg.drawImage(c, 0, 0, W, H);
  const px = gg.getImageData(0, 0, W, H).data, a = new Float32Array(W * H);
  for (let i = 0; i < a.length; i++) a[i] = px[i * 4 + 3];
  desenfocarAlfa(a, W, H, Math.max(1, Math.round(Math.max(W, H) / 500)));
  return { a, fraccion: hay / (mw * mh) };
}
function lienzoAnalisis(src) {
  const k = Math.min(1, LADO_ANALISIS / Math.max(src.width, src.height)), c = document.createElement('canvas');
  c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c;
}
async function detectar(v, src) {
  const mp = await mediapipe(), cv = lienzoAnalisis(src), w = cv.width, h = cv.height;
  if (v === 'frontal') {
    const r = mp.cara.detect(cv);
    if (!r.faceLandmarks || !r.faceLandmarks.length) return null;
    const lm = r.faceLandmarks[0].map(p => [p.x * w, p.y * h]);
    let clases = null;
    try { clases = clasesDe(mp, cv); } catch (e) { console.warn(e); }
    const res = frontalDesde(lm, clases, w, h);
    if (res && clases) res.cobertura = coberturaPelo(clases, w, h, { lm });
    return res;
  }
  const clases = clasesDe(mp, cv);
  const cab = mascara(clases, w, h, [CLASE.PELO, CLASE.PIEL_CARA]);
  if (v === 'perfil') {
    // El lado hacia el que mira se decide solo: pose (nariz delante de las orejas) + máscara (cara delante del pelo).
    // Así funciona igual con perfil derecho, izquierdo o selfie en espejo.
    let L = null;
    try { const r = mp.pose.detect(cv); L = r.landmarks && r.landmarks[0]; } catch (e) { console.warn(e); }
    const P = i => [L[i].x * w, L[i].y * h];
    const semilla = L ? P(0) : [w / 2, h * 0.4];
    const cabeza = region(cab, w, h, semilla[0], semilla[1]);
    const sm = sentidoPerfil(clases, cabeza, w, h, CLASE);
    let ojoY, bocaY, nariz, voto = sm.s, avisos = [];
    if (L) {
      nariz = P(0); ojoY = (P(2)[1] + P(5)[1]) / 2; bocaY = (P(9)[1] + P(10)[1]) / 2;
      const orejasX = (P(7)[0] + P(8)[0]) / 2, d = Math.max(4, bocaY - ojoY), dx = orejasX - nariz[0];
      if (Math.abs(dx) > d * 0.3) voto += 2 * Math.sign(dx);
      if (Math.abs(dx) < d * 1.2) avisos.push('La foto no parece un perfil a 90°: revisa los puntos.');
    } else if (sm.cara) {
      // Sin pose (selfie muy cerca): ojos, boca y nariz estimados desde la cara
      const hc = sm.cara.bot - sm.cara.top;
      ojoY = sm.cara.top + hc * 0.42; bocaY = sm.cara.top + hc * 0.8;
      nariz = [voto >= 0 ? 0 : w, sm.cara.top + hc * 0.62];
    }
    const miraIzq = voto >= 0;
    const lado = miraIzq ? 'izquierda' : 'derecha';
    if (ojoY != null) {
      if (!L) {   // punta de la nariz: el punto de la cara más adelante a esa altura
        const y = Math.round(nariz[1]); let mejor = null;
        for (let x = 0; x < w; x++) if (cabeza[y * w + x]) { if (miraIzq) { mejor = x; break; } mejor = x; }
        if (mejor != null) nariz = [mejor, y];
      }
      const oreja = [nariz[0] + (miraIzq ? 1 : -1) * w * 0.2, nariz[1]];
      const puntos = perfilDesde(cabeza, w, h, ojoY, bocaY, nariz, oreja);
      if (puntos) return { puntos, avisos: avisos.length ? avisos : [`Perfil mirando a la ${lado}. Revisa los puntos si algo no calza.`] };
    }
    return { puntos: plantillaPerfil(w, h, miraIzq), avisos: [`No se encontraron los puntos solos (perfil mirando a la ${lado}). Ajústalos tocando cada uno.`], manual: true };
  }
  const reg = region(cab, w, h, w / 2, h / 2);
  if (reg.reduce((a, b) => a + b, 0) < .03 * w * h) return null;
  const puntos = cenitalDesde(reg, w, h);
  return puntos && { puntos, avisos: ['Revisa que los 4 puntos toquen el borde de la cabeza.'], cobertura: coberturaPelo(clases, w, h, { cabeza: reg }) };
}

// ===================== Errores visibles (para diagnosticar en el celular) =====================
function mostrarError(err) {
  const msg = (err && (err.message || err.reason && err.reason.message || err.reason)) || String(err);
  console.error(err);
  let t = document.getElementById('toast-error');
  if (!t) { t = document.createElement('div'); t.id = 'toast-error'; t.setAttribute('role', 'alert'); document.body.appendChild(t); t.addEventListener('click', () => { t.hidden = true; }); }
  t.textContent = 'Error: ' + msg + ' (toca para cerrar)'; t.hidden = false;
}
addEventListener('error', e => mostrarError(e.error || e.message));
addEventListener('unhandledrejection', e => mostrarError(e.reason));

// ===================== Estado =====================
let registros = [];
async function recargar() {
  registros = (await BD.todos()).filter(r => !r.borrado);
  if (esCliente()) registros = registros.filter(r => claveCliente(r.cliente) === perfil.cliente_clave);
}
let cur = nuevo();
const editando = {}, sel = {};
function nuevo(quien = 'barbero') {
  return { id: null, fecha: null, notas: '', fotos: {}, src: {}, puntos: {}, comp: null, avisos: {}, pelo: { quien, sexo: 'hombre', deseado: 'medio', densidad: 'normal', largo: 'mojado', textura: 'liso' } };
}

// ===================== Navegación =====================
function ir(p) {
  const bv = document.getElementById('banda-version');
  if (bv && !bv.hidden && (p === 'historial' || p === 'cuenta')) setTimeout(revisarVersion, 300);   // al salir del probador o de las fotos, se actualiza sola
  ['historial', 'nuevo', 'ficha', 'probador', 'cuenta', 'cliente'].forEach(x => { $('#p-' + x).hidden = x !== p; });
  $('#t-cuenta').classList.toggle('on', p === 'cuenta');
  $('#t-historial').classList.toggle('on', p === 'historial');
  $('#t-nuevo').classList.toggle('on', p === 'nuevo');
  $('#sub').textContent = { historial: nombreInicio(), nuevo: 'Fotos y puntos', ficha: 'Ficha', probador: 'Probador', cuenta: 'Cuenta', cliente: 'Cliente' }[p];
  window.scrollTo(0, 0);
  if (p === 'nuevo') Object.keys(VISTAS).forEach(dibujar);
}
$('#t-historial').addEventListener('click', () => { pintarLista(); ir('historial'); });
$('#t-cuenta').addEventListener('click', () => { pintarCuenta(); ir('cuenta'); });
$('#t-nuevo').addEventListener('click', () => {
  if (esCliente()) return;
  mediapipe().catch(() => {}); // empieza a descargar los modelos mientras se toman las fotos
  if (cur.id || !Object.keys(cur.src).length) { cur = nuevo(esInvitado() || !usuarioNube ? 'yo' : cur.pelo.quien); $('#nombre').value = esInvitado() ? (perfil.nombre || '') : ''; $('#tel').value = ''; pintarPasos(); }
  ir('nuevo');
});

// ===================== Pantalla de nuevo análisis =====================
function pintarPelo() {
  document.querySelectorAll('#p-nuevo .seg[data-grupo]').forEach(g => {
    const k = g.dataset.grupo;
    g.innerHTML = OPC[k].map(o => `<button type="button" data-op="${k}|${o[0]}" aria-pressed="${cur.pelo[k] === o[0]}">${o[1]}${typeof o[2] === 'string' && o[2] ? `<small>${o[2]}</small>` : ''}</button>`).join('');
  });
  $('#campo-deseado').hidden = cur.pelo.sexo !== 'mujer';
  const seco = cur.pelo.largo !== 'mojado', t = grosorPelo(cur.pelo);
  $('#campo-textura').hidden = !seco || cur.pelo.largo === 'rapado';
  $('#nota-pelo').textContent = seco
    ? `Se descontarán unos ${String(t).replace('.', ',')} cm de pelo por lado al medir el cráneo. Los puntos del cráneo van en el borde del pelo.`
    : 'Medición más precisa: el pelo no suma volumen.';
}
function pintarPasos() {
  $('#titulo-nuevo').textContent = cur.id ? 'Editar análisis' : 'Nuevo análisis';
  $('#pasos').innerHTML = Object.entries(VISTAS).map(([v, d], i) => `<div class="card" id="c-${v}">
    <div class="cab"><h2><b>${i + 1}</b> ${d.t}</h2><span class="tag">${d.ob ? 'Obligatoria' : 'Opcional'}</span></div>
    <p class="ayuda">${d.h}</p>
    <canvas class="cv" id="cv-${v}" hidden></canvas>
    <div class="chips" id="ch-${v}" hidden></div>
    <div class="btns"><button type="button" class="pri" data-cam="${v}" id="lb-${v}">Tomar foto</button>
      <label class="btn">Galería<input type="file" accept="image/*" data-v="${v}"></label></div>
    <div class="btns dos" id="ed-${v}" hidden><button type="button" data-ed="${v}">Ajustar puntos</button><button type="button" data-quitar="${v}">Quitar foto</button></div>
    <div class="msg" id="ms-${v}"></div></div>`).join('');
  $('#pasos').querySelectorAll('input[type=file]').forEach(i => i.addEventListener('change', async e => {
    const f = e.target.files[0], v = e.target.dataset.v; e.target.value = '';
    if (!f) return;
    $('#ms-' + v).textContent = 'Preparando foto…';
    try { const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' }).catch(() => cargarImg(URL.createObjectURL(f))); await ponerFoto(v, bmp); }
    catch (err) { $('#ms-' + v).textContent = 'No se pudo leer esa imagen.'; }
  }));
  Object.keys(VISTAS).forEach(v => { conectar(v); refrescar(v); });
  pintarPelo(); estadoNuevo();
}
function cargarImg(url) { return new Promise((ok, ko) => { const im = new Image(); im.onload = () => ok(im); im.onerror = ko; im.src = url; }); }
function refrescar(v) {
  const tiene = !!cur.src[v], ed = !!editando[v] && tiene;
  $('#cv-' + v).hidden = !tiene; $('#ed-' + v).hidden = !tiene;
  $('#c-' + v).classList.toggle('ok', tiene);
  $('#lb-' + v).textContent = tiene ? 'Repetir foto' : 'Tomar foto';
  $('#cv-' + v).classList.toggle('ed', ed); $('#ch-' + v).hidden = !ed;
  const b = $(`[data-ed="${v}"]`); b.textContent = ed ? 'Listo' : 'Ajustar puntos'; b.classList.toggle('pri', ed);
  if (ed) chips(v);
  dibujar(v);
}
function estadoNuevo() {
  const n = Object.keys(cur.src).length;
  $('#btn-ver').disabled = !cur.src.frontal;
  $('#estado').textContent = !cur.src.frontal ? 'Falta la foto frontal' : `${n} de 3 fotos` + (n < 3 ? ' · las demás son opcionales' : '');
}
async function ponerFoto(v, fuente) {
  const w0 = fuente.videoWidth || fuente.naturalWidth || fuente.width, h0 = fuente.videoHeight || fuente.naturalHeight || fuente.height;
  const k = Math.min(1, LADO_FOTO / Math.max(w0, h0)), c = document.createElement('canvas');
  c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  c.getContext('2d').drawImage(fuente, 0, 0, c.width, c.height);
  cur.src[v] = c;
  cur.fotos[v] = await new Promise(ok => c.toBlob(ok, 'image/jpeg', .88));
  cur.puntos[v] = plantilla(v, c.width, c.height);
  editando[v] = false; sel[v] = VISTAS[v].pts[0][0];
  refrescar(v); estadoNuevo();
  const ms = $('#ms-' + v);
  ms.textContent = mpPromesa ? 'Analizando…' : 'Analizando… (la primera vez descarga los modelos, unos 10 MB)';
  try {
    const r = await detectar(v, c);
    if (!r) throw new Error('sin detección');
    cur.puntos[v] = { ...r.puntos, w: c.width, h: c.height };
    if (v === 'frontal') cur.comp = r.comp;
    if (r.manual) editando[v] = true;
    if (r.cobertura != null) {
      cur.pelo.cob = { ...(cur.pelo.cob || {}), [v]: r.cobertura };
      const cobs = Object.values(cur.pelo.cob), d = densidadDe(Math.min(...cobs));
      if (d && !cur.pelo.densidadManual) {
        cur.pelo.densidad = d; pintarPelo();
        if (d !== 'normal') r.avisos = [...(r.avisos || []), d === 'calvo' ? 'Se detectó muy poco pelo: se recomendarán rapados y degradados cortos.' : 'Se detectó pelo escaso o entradas: se recomendarán cortes cortos con textura.'];
      }
    }
    ms.textContent = (r.avisos || []).join(' ') || 'Puntos detectados. Revísalos con Ajustar puntos si algo no calza.';
  } catch (e) {
    console.warn(e);
    editando[v] = true;
    ms.textContent = navigator.onLine === false && !mpPromesa
      ? 'Sin internet para descargar los modelos. Ubica los puntos a mano.'
      : 'No se detectó automáticamente. Ubica los puntos a mano: elige el punto y toca la foto.';
  }
  refrescar(v);
}

function nuevaVisita(nombre, tel) {
  try {
    const quien = (cur && cur.pelo && cur.pelo.quien) || 'barbero';
    cur = nuevo(quien);
    $('#nombre').value = nombre || ''; $('#tel').value = tel || '';
    Object.keys(VISTAS).forEach(v => { editando[v] = false; sel[v] = VISTAS[v].pts[0][0]; });
    pintarPasos();
  } catch (err) {
    console.error(err);
    $('#estado').textContent = 'Error al preparar el análisis: ' + err.message;
  }
  ir('nuevo');
}
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'b-nueva-visita') { nuevaVisita(b.dataset.nombre, b.dataset.tel); return; }
  if (b.dataset.visita) { abrir(b.dataset.visita).catch(mostrarError); return; }
  if (b.dataset.op) { const [k, val] = b.dataset.op.split('|'); cur.pelo[k] = val; if (k === 'densidad') cur.pelo.densidadManual = true; pintarPelo(); return; }
  if (b.dataset.ed) { const v = b.dataset.ed; editando[v] = !editando[v]; refrescar(v); }
  if (b.dataset.quitar) { const v = b.dataset.quitar; ['src', 'fotos', 'puntos'].forEach(k => delete cur[k][v]); if (v === 'frontal') cur.comp = null; editando[v] = false; $('#ms-' + v).textContent = ''; refrescar(v); estadoNuevo(); }
  if (b.dataset.pt) { const [v, k] = b.dataset.pt.split('|'); sel[v] = k; chips(v); dibujar(v); }
  if (b.dataset.cam) abrirCamara(b.dataset.cam);
});

// ===================== Editor de puntos =====================
function chips(v) {
  $('#ch-' + v).innerHTML = VISTAS[v].pts.map(([k, l], i) => `<button type="button" class="chip ${sel[v] === k ? 'on' : ''}" data-pt="${v}|${k}">${i + 1}. ${l}</button>`).join('');
}
function dibujar(v) {
  const cv = $('#cv-' + v), s = cur.src[v]; if (!cv || !s || cv.hidden) return;
  const cw = cv.clientWidth || cv.parentNode.clientWidth, ch = cw * s.height / s.width, dpr = devicePixelRatio || 1;
  cv.style.height = ch + 'px'; cv.width = cw * dpr; cv.height = ch * dpr;
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.drawImage(s, 0, 0, cw, ch);
  const p = cur.puntos[v].p, A = k => [p[k][0] * cw, p[k][1] * ch], d = VISTAS[v], ed = !!editando[v];
  g.lineWidth = 2; g.setLineDash([6, 4]); g.strokeStyle = 'rgba(255,255,255,.85)';
  d.hz.forEach(k => { const y = A(k)[1]; g.beginPath(); g.moveTo(0, y); g.lineTo(cw, y); g.stroke(); });
  g.setLineDash([]); g.strokeStyle = '#d0142c';
  d.lin.forEach(([a, b]) => { g.beginPath(); g.moveTo(...A(a)); g.lineTo(...A(b)); g.stroke(); });
  d.pts.forEach(([k], i) => {
    const [x, y] = A(k), on = ed && sel[v] === k;
    g.beginPath(); g.arc(x, y, on ? 11 : 8, 0, 7); g.fillStyle = on ? '#ffd400' : '#d0142c'; g.fill();
    g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke();
    g.fillStyle = on ? '#000' : '#fff'; g.font = '700 10px Inter,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(i + 1, x, y + .5);
  });
}
function conectar(v) {
  const cv = $('#cv-' + v); let drag = null;
  const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, r]; };
  cv.addEventListener('pointerdown', e => {
    if (!editando[v]) return; e.preventDefault();
    const [x, y, r] = pos(e), p = cur.puntos[v].p; let best = null, bd = 34;
    for (const k in p) { const d = Math.hypot((p[k][0] - x) * r.width, (p[k][1] - y) * r.height); if (d < bd) { bd = d; best = k; } }
    if (best) { drag = best; sel[v] = best; }
    else { p[sel[v]] = [x, y]; const ids = VISTAS[v].pts.map(q => q[0]); sel[v] = ids[(ids.indexOf(sel[v]) + 1) % ids.length]; }
    cv.setPointerCapture(e.pointerId); chips(v); dibujar(v);
  });
  cv.addEventListener('pointermove', e => { if (!drag) return; const [x, y] = pos(e); cur.puntos[v].p[drag] = [Math.min(Math.max(x, 0), 1), Math.min(Math.max(y, 0), 1)]; dibujar(v); });
  cv.addEventListener('pointerup', () => { drag = null; chips(v); });
}
new ResizeObserver(() => Object.keys(VISTAS).forEach(dibujar)).observe($('main'));

// ===================== Cámara en vivo =====================
const cam = $('#camara'), video = cam.querySelector('video'), cuenta = $('#cam-cuenta');
let flujo = null, vistaCam = null, lado = 'environment', temporizador = false;
async function iniciarFlujo() {
  detenerFlujo();
  flujo = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: lado }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
  video.srcObject = flujo; video.classList.toggle('espejo', lado === 'user');
  await video.play().catch(() => {});
}
function detenerFlujo() { if (flujo) flujo.getTracks().forEach(t => t.stop()); flujo = null; video.srcObject = null; }
async function abrirCamara(v) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { $(`#c-${v} input[type=file]`).click(); return; }
  vistaCam = v;
  lado = cur.pelo.quien === 'yo' ? 'user' : 'environment';
  $('#cam-titulo').textContent = VISTAS[v].t;
  cam.querySelectorAll('[data-guia]').forEach(g => { g.style.display = g.dataset.guia === v ? '' : 'none'; });
  cam.hidden = false; document.body.classList.add('cam-abierta');
  try { await iniciarFlujo(); }
  catch (e) { cerrarCamara(); $('#ms-' + v).textContent = 'No se pudo abrir la cámara. Revisa el permiso de cámara del navegador para este sitio, o usa Galería.'; }
}
function cerrarCamara() { detenerFlujo(); cam.hidden = true; cuenta.hidden = true; document.body.classList.remove('cam-abierta'); }
$('#cam-cerrar').addEventListener('click', cerrarCamara);
$('#cam-girar').addEventListener('click', async () => { lado = lado === 'user' ? 'environment' : 'user'; try { await iniciarFlujo(); } catch (e) { /* una sola cámara */ } });
$('#cam-temp').addEventListener('click', e => { temporizador = !temporizador; e.currentTarget.setAttribute('aria-pressed', String(temporizador)); });
$('#cam-disparar').addEventListener('click', async () => {
  if (!flujo || !video.videoWidth) return;
  if (temporizador) {
    cuenta.hidden = false;
    for (let s = 3; s > 0; s--) { cuenta.textContent = s; await new Promise(r => setTimeout(r, 1000)); if (cam.hidden) return; }
    cuenta.hidden = true;
  }
  cam.classList.add('flash'); setTimeout(() => cam.classList.remove('flash'), 160);
  const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
  c.getContext('2d').drawImage(video, 0, 0);
  const v = vistaCam; cerrarCamara();
  await ponerFoto(v, c);
  const sig = { frontal: 'perfil', perfil: 'cenital' }[v];
  if (sig && !cur.src[sig]) $('#c-' + sig).scrollIntoView({ behavior: 'smooth', block: 'center' });
});
document.addEventListener('visibilitychange', () => { if (document.hidden && !cam.hidden) cerrarCamara(); });

// ===================== Ficha =====================
$('#btn-ver').addEventListener('click', () => {
  if (!$('#nombre').value.trim()) { $('#estado').textContent = 'Escribe el nombre del cliente'; $('#nombre').focus(); return; }
  mostrarFicha();
});
const urls = {};
function urlFoto(v) { const b = cur.fotos[v]; if (!b) return null; if (!urls[v] || urls[v].b !== b) { if (urls[v]) URL.revokeObjectURL(urls[v].u); urls[v] = { b, u: URL.createObjectURL(b) }; } return urls[v].u; }
function mostrarFicha() {
  const r = medir(cur.puntos, cur.pelo, cur.comp); cur.res = r;
  const fc = recRostro(r.forma, cur.pelo.sexo), ks = recCraneo(r.craneo, cur.pelo.sexo), li = a => a.map(x => `<li>${esc(x)}</li>`).join('');
  const nombre = $('#nombre').value.trim(), fecha = cur.fecha ? new Date(cur.fecha) : new Date(), c = cur.comp;
  const kCli = claveCliente(nombre), tienePerfil = registros.some(x => claveCliente(x.cliente) === kCli);
  $('#p-ficha').innerHTML = `${tienePerfil ? `<button type="button" class="volver" id="b-perfil">← Perfil de ${esc(nombre)}</button>` : ''}<h2 class="titulo">${esc(nombre)}</h2>
  <p class="ayuda" style="margin:0">${fecha.toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: 'numeric' })}${$('#tel').value ? ' · ' + esc($('#tel').value) : ''}</p>
  <div class="fotos">${Object.keys(VISTAS).map(v => urlFoto(v) ? `<img src="${urlFoto(v)}" alt="Foto ${VISTAS[v].t}">` : '').join('')}</div>
  <div class="kpis">
    <div class="kpi"><small>Rostro</small><strong>${r.forma}</strong><span>largo/ancho ${r.rel}</span></div>
    <div class="kpi"><small>Cráneo</small><strong>${r.craneo || 'Sin datos'}</strong><span>${r.ci == null ? 'falta perfil o desde arriba' : 'IC ' + r.ci}</span></div>
    <div class="kpi"><small>Perfil</small><strong>${r.perfil ? r.perfil.t : 'Sin datos'}</strong><span>${r.perfil ? 'ángulo ' + r.perfil.ang + '°' : 'falta foto de perfil'}</span></div>
    <div class="kpi"><small>Temperamento</small><strong>${r.temp[0]}</strong><span>${r.temp[1]}</span></div>
  </div>
  ${r.pelo.cm > 0 ? `<p class="nota">Pelo seco: se descontaron unos ${String(r.pelo.cm).replace('.', ',')} cm por lado. Precisión del cráneo: <b>${r.pelo.conf}</b>.${r.pelo.conf === 'baja' ? ' Para un resultado firme, repetir con el pelo mojado.' : ''}</p>` : ''}
  <button type="button" class="probar-cta solo-equipo" id="btn-probar"><span class="logo"><i></i></span><span><b>Probar cortes y color</b><small>Cortes recomendados y no recomendados con IA, y cambio de color de pelo</small></span></button>
  ${(() => { const ps = Object.keys(cur.fotos).filter(k => k.startsWith('prueba-')); return ps.length ? `<h3 class="grupo">Cortes probados</h3><div class="fotos">${ps.map(k => `<figure class="fig-prueba"><img src="${urlFoto(k)}" alt=""><figcaption>${esc(nombrePrueba(k.slice(7)))}</figcaption></figure>`).join('')}</div>` : ''; })()}
  ${!usuarioNube && Nube.configurada() ? `<div class="card ok" id="ficha-cta"><h3 style="font-size:19px;margin-bottom:4px">¿Quieres guardar tu análisis?</h3>
    <p class="ayuda" style="margin-top:0">Crea tu cuenta gratis y lo verás en cualquier teléfono. Tu barbero también podrá verlo.</p>
    <form id="f-cta"><div class="campo"><label>Tu nombre<input name="nombre" required maxlength="60" value="${esc(nombre)}"></label></div>
      <div class="campo"><label>Tu correo<input type="email" name="mail" autocomplete="email" required></label></div>
      <div class="campo"><label>Clave (8 caracteres mínimo)<input type="password" name="clave" autocomplete="new-password" minlength="8" required></label></div>
      <input name="web" tabindex="-1" autocomplete="off" class="trampa" aria-hidden="true">
      <button class="pri" style="width:100%">Crear cuenta y guardar</button></form>
    <p class="msg" id="m-cta" aria-live="polite"></p>
    <button type="button" class="olvido" id="b-cta-entrar" style="width:100%;background:none;border:0;color:var(--mut)">Ya tengo cuenta: entrar</button></div>` : ''}
  <div class="acciones no-cliente">
    <button class="pri ancho" id="btn-guardar">${cur.id ? 'Guardar cambios' : 'Guardar en historial'}</button>
    <button id="btn-editar">Editar puntos</button><button id="btn-compartir">Compartir</button>
  </div>
  <div class="acciones exportar"><button type="button" id="btn-pdf">Descargar PDF</button><button type="button" id="btn-html">Descargar HTML</button></div>
  <p class="msg" id="msg-ficha" aria-live="polite"></p>
  <div class="card rec"><h3>Rostro ${r.forma.toLowerCase()}</h3><p class="ayuda" style="margin-top:0">${fc.d}</p>
    <b>Corte</b><ul>${li(fc.c)}</ul><b>${fc.bt}</b><ul>${li(fc.b)}</ul>${fc.x.length ? `<b class="no">Evitar</b><ul>${li(fc.x)}</ul>` : ''}</div>
  ${ks ? `<div class="card rec"><h3>Cráneo ${r.subtipo}</h3><p class="ayuda" style="margin-top:0">${ks.d}</p><ul>${li(ks.c)}</ul>${ks.x.length ? `<b class="no">Evitar</b><ul>${li(ks.x)}</ul>` : ''}</div>` : ''}
  ${r.temp[2] ? `<div class="card rec"><h3>Temperamento: ${esc(r.temp[0])}</h3><p class="ayuda" style="margin-top:0">Según visagismo, por las ${esc(r.temp[1])} del rostro.</p>
    ${Object.entries(r.temp[2].pct).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="temp-f"><span>${k}</span><div class="bar"><i style="width:${v}%;background:${{ 'Colérico': 'var(--red)', 'Sanguíneo': '#f59e0b', 'Melancólico': 'var(--blue)', 'Fleumático': '#22c55e' }[k]}"></i></div><b>${v} %</b></div>`).join('')}
    <p style="margin:10px 0 0">${esc(r.temp[2].texto)}</p></div>` : ''}
  ${r.aj.length ? `<div class="card rec"><h3>Ajustes finos</h3><ul>${li(r.aj)}</ul></div>` : ''}
  <div class="card rec"><h3>Tercios faciales</h3>
    <div class="bar"><i style="width:${r.T[0]}%;background:var(--blue)"></i><i style="width:${r.T[1]}%;background:var(--ink)"></i><i style="width:${r.T[2]}%;background:var(--red)"></i></div>
    <table><tr><td>Superior (pelo–entrecejo)</td><td class="n">${r.T[0].toFixed(0)} %</td></tr><tr><td>Medio (entrecejo–nariz)</td><td class="n">${r.T[1].toFixed(0)} %</td></tr><tr><td>Inferior (nariz–mentón)</td><td class="n">${r.T[2].toFixed(0)} %</td></tr></table>
    <p class="ayuda">Ideal clásico: tres tercios iguales.</p></div>
  ${c ? `<div class="card rec"><h3>Rasgos</h3><table>
    <tr><td>Ojos</td><td>${c.ojos.clase}, inclinación ${c.ojos.inclClase}</td></tr>
    <tr><td>Nariz</td><td>${c.nariz.clase}</td></tr>
    <tr><td>Labios</td><td>${c.boca.labios}</td></tr>
    <tr><td>Cejas</td><td>${c.cejas.forma}, ${c.cejas.dir}</td></tr>
    <tr><td>Simetría</td><td>${c.simetria.clase} (${String(c.simetria.desv).replace('.', ',')} %)</td></tr></table></div>` : ''}
  <div class="card rec"><h3>Proporciones</h3><table>
    <tr><td>Frente / pómulos</td><td class="n">${r.fp}</td></tr><tr><td>Mandíbula / pómulos</td><td class="n">${r.mp}</td></tr>
    ${r.ci != null ? `<tr><td>Índice cefálico (${esc(r.fuente)})</td><td class="n">${r.ci}</td></tr>` : ''}</table>
    <p class="ayuda">Índice cefálico: menos de 76 dolicocéfalo, 76 a 80,9 mesocéfalo, 81 o más braquicéfalo. Es una aproximación desde fotos.</p></div>
  ${esCliente() ? (cur.notas ? `<div class="card gris"><h3 style="font-size:19px;margin-bottom:8px">Notas del barbero</h3><p style="margin:0;white-space:pre-wrap">${esc(cur.notas)}</p></div>` : '') : `<div class="card gris"><h3 style="font-size:19px;margin-bottom:8px">Notas del barbero</h3>
    <textarea id="notas" rows="3" placeholder="Corte realizado, número de máquina, preferencias…">${esc(cur.notas)}</textarea></div>`}
  ${cur.id && puedeBorrar() ? `<button id="btn-borrar" style="width:100%;color:var(--red)">Borrar este análisis</button>` : ''}`;
  if ($('#notas')) $('#notas').addEventListener('input', e => { cur.notas = e.target.value; });
  $('#btn-editar').addEventListener('click', () => ir('nuevo'));
  if ($('#b-perfil')) $('#b-perfil').addEventListener('click', () => abrirCliente(kCli));
  $('#btn-guardar').addEventListener('click', () => guardar());
  $('#btn-probar').addEventListener('click', () => { if (!cur.src.frontal) return; mostrarProbador(); });
  $('#btn-compartir').addEventListener('click', async e => {
    const txt = fichaTexto(nombre, r, cur.notas);
    try { if (navigator.share) await navigator.share({ title: 'Ficha Estudio Dueik', text: txt }); else { await navigator.clipboard.writeText(txt); e.target.textContent = 'Copiada'; } }
    catch (err) { if (err.name !== 'AbortError') { try { await navigator.clipboard.writeText(txt); e.target.textContent = 'Copiada'; } catch (x) { /* nada */ } } }
  });
  if ($('#btn-borrar')) $('#btn-borrar').addEventListener('click', borrar);
  $('#btn-pdf').addEventListener('click', () => { rastrear('ficha_pdf'); document.body.classList.add('imprimiendo'); setTimeout(() => { window.print(); }, 50); });
  $('#btn-html').addEventListener('click', () => { rastrear('ficha_html'); descargarHTML(nombre).catch(mostrarError); });
  if ($('#f-cta')) {
    $('#f-cta').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target, m = $('#m-cta'), bt = f.querySelector('button'); bt.disabled = true;
      m.textContent = 'Guardando y creando tu cuenta…';
      try {
        if (!$('#nombre').value.trim()) $('#nombre').value = f.nombre.value.trim();
        await guardar();
        await Nube.registrar(f.nombre.value.trim(), f.mail.value.trim(), f.clave.value, f.web.value);
        rastrear('registro', 'al terminar la ficha');
        await alEntrar();
        avisar('¡Cuenta creada! Tu análisis quedó guardado en tu cuenta.');
        mostrarFicha();
      } catch (err) { m.textContent = err.message; bt.disabled = false; }
    });
    $('#b-cta-entrar').addEventListener('click', async () => { if (!cur.id) await guardar(); ir('cuenta'); pintarCuenta(); });
  }
  ir('ficha');
}
addEventListener('afterprint', () => document.body.classList.remove('imprimiendo'));
// Ficha como página HTML independiente (fotos incluidas), para guardar o enviar
async function descargarHTML(nombre) {
  const copia = $('#p-ficha').cloneNode(true);
  copia.querySelectorAll('button, form, .acciones, .volver, #ficha-cta, .solo-equipo, .msg').forEach(x => x.remove());
  const aData = img => new Promise(ok => {
    try { const c = document.createElement('canvas'), k = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); ok(c.toDataURL('image/jpeg', 0.85)); } catch (e) { ok(''); }
  });
  const orig = [...$('#p-ficha').querySelectorAll('img')], dest = [...copia.querySelectorAll('img')];
  for (let i = 0; i < dest.length; i++) { const o = orig.find(x => x.getAttribute('src') === dest[i].getAttribute('src')); dest[i].src = o ? await aData(o) : ''; }
  const css = [...document.querySelectorAll('style')].map(x => x.textContent).join('\n');
  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Visagismo · ${esc(nombre)} · Estudio Dueik</title><style>${css}
body{padding:20px 16px 40px;max-width:760px;margin:0 auto}.exportado-cab{display:flex;align-items:center;gap:10px;margin-bottom:14px}.exportado-cab b{font-size:20px}</style></head>
<body><div class="exportado-cab"><span class="logo"><i></i></span><b>Estudio Dueik · Visagismo</b></div>${copia.innerHTML}
<p class="ayuda" style="margin-top:24px">Generado con Estudio Dueik · ${esc(location.origin)}</p></body></html>`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  a.download = `Visagismo ${nombre.replace(/[^\p{L}\p{N} _.-]/gu, '').trim() || 'ficha'}.html`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function guardar() {
  const m = $('#msg-ficha'), b = $('#btn-guardar'); b.disabled = true;
  try {
    if (!cur.id) rastrear('analisis', $('#nombre').value.trim() ? 'con nombre' : '');
    const id = cur.id || ('a' + Date.now());
    const prev = registros.find(r => r.id === id) || {};
    const reg = {
      remoto: prev.remoto, rutas: prev.rutas, sync: false,
      id, cliente: $('#nombre').value.trim(), telefono: $('#tel').value.trim(),
      fecha: cur.fecha || new Date().toISOString(), actualizado: new Date().toISOString(),
      notas: cur.notas, pelo: cur.pelo, puntos: cur.puntos, comp: cur.comp, resultado: cur.res, fotos: { ...cur.fotos },
    };
    await BD.guardar(reg);
    cur.id = id; cur.fecha = reg.fecha;
    m.textContent = 'Guardado en este equipo.'; b.textContent = 'Guardar cambios';
    await recargar(); sincronizarPronto();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch (e) { m.textContent = 'No se pudo guardar: ' + (e.message || 'error'); }
  b.disabled = false;
}
async function borrar(e) {
  const b = e.currentTarget;
  if (b.dataset.ok !== '1') { b.dataset.ok = '1'; b.textContent = 'Toca otra vez para borrar'; return; }
  const r = registros.find(x => x.id === cur.id);
  if (r && r.remoto) await BD.guardar({ ...r, borrado: true, sync: false, actualizado: new Date().toISOString() });
  else await BD.borrar(cur.id);
  await recargar(); sincronizarPronto();
  cur = nuevo(cur.pelo.quien); pintarPasos(); pintarLista(); ir('historial');
}

// ===================== Historial =====================
const miniaturas = new Map();
function mini(r) {
  const b = r.fotos && r.fotos.frontal; if (!b) return null;
  if (!miniaturas.has(r.id) || miniaturas.get(r.id).b !== b) miniaturas.set(r.id, { b, u: URL.createObjectURL(b) });
  return miniaturas.get(r.id).u;
}
// Un cliente = todas sus visitas (mismo nombre, sin importar mayúsculas ni espacios)
const claveCliente = n => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');
function clientes() {
  const m = new Map();
  for (const r of registros) {
    const k = claveCliente(r.cliente); if (!k) continue;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return [...m.entries()].map(([k, vs]) => {
    vs.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
    // Nombre mejor escrito (con más mayúsculas) entre todas las visitas
    const nombre = vs.map(v => String(v.cliente || '').trim()).sort((a, b) => (b.match(/\p{Lu}/gu) || []).length - (a.match(/\p{Lu}/gu) || []).length)[0];
    return { k, nombre, visitas: vs, ultima: vs[0], telefono: (vs.find(v => v.telefono) || {}).telefono || '' };
  }).sort((a, b) => (b.ultima.fecha || '').localeCompare(a.ultima.fecha || ''));
}
const fechaCorta = f => new Date(f).toLocaleDateString('es-CL', { day: '2-digit', month: 'short' });
function pintarLista() {
  if (esCliente()) {
    const mio = clientes()[0];
    $('#lista').innerHTML = mio ? `<button type="button" class="item" data-cliente="${esc(mio.k)}">${mini(mio.ultima) ? `<img src="${mini(mio.ultima)}" alt="">` : '<span class="ph"></span>'}<span><b>${esc(mio.nombre)}</b><small>Ver mi perfil, mis análisis y mis cortes</small></span><time>Abrir</time></button>`
      : `<div class="vacio">${sincronizando ? 'Cargando tus análisis…' : 'Aún no tienes análisis guardados. Tu barbero los verá aquí contigo.'}</div>`;
    $('#lista').querySelectorAll('[data-cliente]').forEach(b => b.addEventListener('click', () => abrirCliente(b.dataset.cliente)));
    return;
  }
  const q = $('#buscar').value.trim().toLowerCase();
  const cs = clientes().filter(c => !q || c.k.includes(q) || (c.telefono || '').includes(q));
  $('#clientes-dl').innerHTML = clientes().map(c => `<option value="${esc(c.nombre)}">`).join('');
  if (!cs.length) { $('#lista').innerHTML = !usuarioNube || esInvitado() ? '' : `<div class="vacio">${q ? 'Ningún cliente coincide con la búsqueda.' : 'Aún no hay análisis guardados.<br>Toca <b>Nuevo</b> para el primero.'}</div>`; return; }
  $('#lista').innerHTML = cs.map(c => { const r = c.ultima; return `<button type="button" class="item" data-cliente="${esc(c.k)}">
    ${mini(r) ? `<img src="${mini(r)}" alt="">` : '<span class="ph"></span>'}
    <span><b>${esc(c.nombre)}</b><small>${esc(r.resultado?.forma || '')}${r.resultado?.craneo ? ' · ' + esc(r.resultado.craneo) : ''} · ${c.visitas.length} ${c.visitas.length === 1 ? 'visita' : 'visitas'}</small></span>
    <time>${esc(fechaCorta(r.fecha))}</time></button>`; }).join('');
  $('#lista').querySelectorAll('[data-cliente]').forEach(b => b.addEventListener('click', () => abrirCliente(b.dataset.cliente)));
}

// ===================== Perfil del cliente =====================
const urlsPerfil = [];
function urlBlob(b) { const u = URL.createObjectURL(b); urlsPerfil.push(u); return u; }
function whatsapp(tel) {
  let d = String(tel || '').replace(/\D/g, '');
  if (!d) return null;
  if (d.length === 9 && d.startsWith('9')) d = '56' + d;   // celular chileno sin código de país
  return 'https://wa.me/' + d;
}
let clienteAbierto = null;
function abrirCliente(k) {
  const c = clientes().find(x => x.k === k); if (!c) { ir('historial'); return; }
  clienteAbierto = k;
  while (urlsPerfil.length) URL.revokeObjectURL(urlsPerfil.pop());
  const r = c.ultima, res = r.resultado || {}, wa = whatsapp(c.telefono);
  const foto = r.fotos && r.fotos.frontal;
  const pruebasTodas = c.visitas.flatMap(v => Object.entries(v.fotos || {}).filter(([kk]) => kk.startsWith('prueba-')).map(([kk, b]) => ({ id: kk.slice(7), b, v })));
  const primera = c.visitas[c.visitas.length - 1];
  $('#p-cliente').innerHTML = `
    <button type="button" class="volver solo-equipo" id="b-volver-hist">← Clientes</button>
    <div class="perfil-cab card">
      ${foto ? `<img class="perfil-foto" src="${urlBlob(foto)}" alt="Foto de ${esc(c.nombre)}">` : '<span class="perfil-foto ph"></span>'}
      <div><h2 class="titulo" style="margin:0 0 4px">${esc(c.nombre)}</h2>
        <p class="ayuda" style="margin:0">${c.visitas.length} ${c.visitas.length === 1 ? 'visita' : 'visitas'} · cliente desde ${esc(fechaCorta(primera.fecha))}</p>
        ${c.telefono ? `<p class="ayuda" style="margin:4px 0 0">${esc(c.telefono)}</p>` : ''}</div>
    </div>
    <div class="acciones solo-equipo">
      <button class="pri ancho" id="b-nueva-visita">Nuevo análisis para ${esc(c.nombre.split(' ')[0])}</button>
      ${wa ? `<a class="btn" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
      ${c.telefono ? `<a class="btn" href="tel:${esc(c.telefono.replace(/[^\d+]/g, ''))}">Llamar</a>` : ''}
    </div>
    ${res.forma ? `<h3 class="grupo">Último análisis · ${esc(fechaCorta(r.fecha))}</h3>
    <div class="kpis" style="margin-top:0">
      <div class="kpi"><small>Rostro</small><strong>${esc(res.forma)}</strong></div>
      <div class="kpi"><small>Cráneo</small><strong>${esc(res.craneo || 'Sin datos')}</strong>${res.ci ? `<span>IC ${esc(res.ci)}</span>` : ''}</div>
      <div class="kpi"><small>Perfil</small><strong>${esc(res.perfil ? res.perfil.t : 'Sin datos')}</strong></div>
      <div class="kpi"><small>Temperamento</small><strong>${esc(res.temp ? res.temp[0] : '—')}</strong></div>
    </div>
    ${(fr => fr ? `<div class="card rec"><h3>Cortes que le quedan</h3><ul>${fr.c.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
      <b class="no">Evitar</b><ul>${fr.x.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : '')(recRostro(res.forma, r.pelo && r.pelo.sexo))}` : ''}
    ${pruebasTodas.length ? `<h3 class="grupo">Cortes probados</h3><div class="fotos">${pruebasTodas.map(p => `<figure class="fig-prueba"><img src="${urlBlob(p.b)}" alt=""><figcaption>${esc(nombrePrueba(p.id))}</figcaption></figure>`).join('')}</div>` : ''}
    ${esEquipo() ? `<div class="card gris" id="acceso-cliente"><p class="msg" style="margin:0">Cargando acceso del cliente…</p></div>` : ''}
    <h3 class="grupo">Visitas</h3>
    ${c.visitas.map(v => `<button type="button" class="item" data-visita="${esc(v.id)}">
      ${v.fotos && v.fotos.frontal ? `<img src="${urlBlob(v.fotos.frontal)}" alt="">` : '<span class="ph"></span>'}
      <span><b>${esc(new Date(v.fecha).toLocaleDateString('es-CL', { day: '2-digit', month: 'long', year: 'numeric' }))}</b>
      <small>${esc(v.resultado?.forma || '')}${v.resultado?.craneo ? ' · ' + esc(v.resultado.craneo) : ''}${v.notas ? ' · ' + esc(v.notas.slice(0, 60)) : ''}</small></span>
      <time>Ver ficha</time></button>`).join('')}`;
  $('#b-volver-hist').addEventListener('click', () => { pintarLista(); ir('historial'); });
  if (esEquipo()) pintarAccesoCliente(c);
  $('#b-nueva-visita').dataset.nombre = c.nombre;
  $('#b-nueva-visita').dataset.tel = c.telefono || '';
  ir('cliente');
}
$('#buscar').addEventListener('input', pintarLista);
async function abrir(id) {
  const r = registros.find(x => x.id === id); if (!r) return;
  cur = nuevo(); Object.assign(cur, { id, fecha: r.fecha, notas: r.notas || '', comp: r.comp || null, pelo: { ...cur.pelo, ...(r.pelo || {}) }, puntos: JSON.parse(JSON.stringify(r.puntos || {})), fotos: { ...(r.fotos || {}) } });
  $('#nombre').value = r.cliente || ''; $('#tel').value = r.telefono || '';
  for (const [v, b] of Object.entries(cur.fotos)) { try { cur.src[v] = await createImageBitmap(b); } catch (e) { delete cur.fotos[v]; } }
  Object.keys(VISTAS).forEach(v => { editando[v] = false; sel[v] = VISTAS[v].pts[0][0]; });
  pintarPasos(); mostrarFicha();
}

// ===================== Respaldo =====================
const aDataURL = b => new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(b); });
$('#btn-exportar').addEventListener('click', async () => {
  const m = $('#msg-respaldo'); m.textContent = 'Preparando respaldo…';
  const datos = [];
  for (const r of registros) {
    const fotos = {};
    for (const [v, b] of Object.entries(r.fotos || {})) fotos[v] = await aDataURL(b);
    const { sync, remoto, rutas, ...limpio } = r;
    datos.push({ ...limpio, fotos });
  }
  const blob = new Blob([JSON.stringify({ app: 'visagismo', version: 1, exportado: new Date().toISOString(), analisis: datos })], { type: 'application/json' });
  const a = document.createElement('a'), hoy = new Date();
  a.href = URL.createObjectURL(blob);
  a.download = `visagismo-respaldo-${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  m.textContent = `Respaldo con ${datos.length} análisis descargado.`;
});
$('#inp-importar').addEventListener('change', async e => {
  const f = e.target.files[0], m = $('#msg-respaldo'); e.target.value = ''; if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    if (j.app !== 'visagismo' || !Array.isArray(j.analisis)) throw new Error('archivo no reconocido');
    let n = 0;
    for (const r of j.analisis) {
      if (!r || typeof r.id !== 'string') continue;
      const fotos = {};
      for (const [v, d] of Object.entries(r.fotos || {})) if (typeof d === 'string' && d.startsWith('data:image/')) fotos[v] = await (await fetch(d)).blob();
      const { sync, remoto, rutas, borrado, ...limpio } = r;
      await BD.guardar({ ...limpio, fotos, sync: false }); n++;
    }
    await recargar(); pintarLista(); sincronizarPronto();
    m.textContent = `Se importaron ${n} análisis.`;
  } catch (err) { m.textContent = 'No se pudo importar: ' + err.message; }
});

// ===================== Instalación y modo sin conexión =====================
let avisoInstalar = window.__bip || null;   // capturado temprano en index.html para no perderlo
const esIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const esInstalada = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
async function instalarApp() {
  if (!avisoInstalar) return false;
  avisoInstalar.prompt(); const r = await avisoInstalar.userChoice; avisoInstalar = null;
  if (r && r.outcome === 'accepted') rastrear('instalar');
  return r && r.outcome === 'accepted';
}
// Actualización automática: cuando se publica una versión nueva, la app se recarga sola si no estás a mitad de algo.
const VERSION_APP = 'v32';
const ocupado = () => !$('#p-nuevo').hidden && Object.keys(cur.src).length > 0 || !$('#p-probador').hidden || !$('#camara').hidden;
function versionNueva(v) {
  let intentada = null; try { intentada = sessionStorage.getItem('vis-recarga'); } catch (e) { /* nada */ }
  if (!ocupado() && intentada !== v) { try { sessionStorage.setItem('vis-recarga', v); } catch (e) { /* nada */ } location.reload(); return; }
  let b = document.getElementById('banda-version');
  if (!b) {
    b = document.createElement('div'); b.id = 'banda-version'; b.className = 'banda';
    b.innerHTML = '<span>Hay una versión nueva de la app.</span><button class="pri" type="button">Actualizar</button>';
    b.querySelector('button').addEventListener('click', () => location.reload());
    document.body.appendChild(b);
  }
  b.hidden = false;
}
// Compara la versión publicada (en sw.js, archivo chico y sin caché) con la que está corriendo
async function revisarVersion() {
  if (!navigator.onLine) return;
  try {
    const t = await (await fetch('/sw.js?v=' + Date.now(), { cache: 'no-store' })).text();
    const v = (t.match(/VERSION = '([^']+)'/) || [])[1];
    if (v && v !== VERSION_APP) versionNueva(v);
  } catch (e) { /* sin red */ }
}
setTimeout(revisarVersion, 4000);
setInterval(revisarVersion, 5 * 60 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) revisarVersion(); });
addEventListener('pageshow', e => { if (e.persisted) revisarVersion(); });
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(reg => {
    setInterval(() => reg.update().catch(() => {}), 5 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(e => console.warn('SW', e));
}
{
  const banda = $('#banda-instalar'), btn = $('#btn-instalar');
  const leer = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const instalada = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const mostrarBanda = !instalada && leer('vis-banda') !== 'no';
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); avisoInstalar = e; if (mostrarBanda) banda.hidden = false; });
  if (avisoInstalar && mostrarBanda) banda.hidden = false;
  addEventListener('appinstalled', () => { avisoInstalar = null; banda.hidden = true; rastrear('instalada'); });
  if (mostrarBanda && esIOS()) { $('#txt-instalar').textContent = 'Para instalar: toca Compartir y luego "Agregar a inicio".'; btn.hidden = true; banda.hidden = false; }
  btn.addEventListener('click', async () => { if (await instalarApp()) banda.hidden = true; });
  $('#btn-cerrar-inst').addEventListener('click', () => { banda.hidden = true; try { localStorage.setItem('vis-banda', 'no'); } catch (e) { /* nada */ } });
}

// ===================== Cuenta, equipo y sincronización =====================
let nubeLista = false, usuarioNube = null, perfil = null, sincronizando = false, ultimaSync = null, errorSync = '', recuperando = false;
const ROL_TXT = { super: 'Superusuario', admin: 'Administrador', barbero: 'Barbero', cliente: 'Cliente', invitado: 'Invitado' };
const esCliente = () => !!perfil && perfil.activo && perfil.rol === 'cliente';
const esEquipo = () => !!perfil && perfil.activo && ['super', 'admin', 'barbero'].includes(perfil.rol);
const esInvitado = () => !!perfil && perfil.activo && perfil.rol === 'invitado';
const puedeAdministrar = () => !!perfil && (perfil.rol === 'super' || perfil.rol === 'admin');
const puedeBorrar = () => !esCliente() && !esInvitado() && (!usuarioNube || puedeAdministrar());

function formLogin(dest, modo) {
  modo = modo || (registros.length && !dest.closest('#p-cuenta') ? 'entrar' : 'crear');
  dest.innerHTML = `<b class="bienv">Bienvenido a Estudio Dueik</b>
    <p class="ayuda">Descubre tu tipo de rostro, la forma de tu cráneo y los cortes que te favorecen.</p>
    <div class="pv-tabs" role="tablist" style="margin-bottom:12px">
      <button type="button" role="tab" data-modo="crear" aria-selected="${modo === 'crear'}">Crear cuenta</button>
      <button type="button" role="tab" data-modo="entrar" aria-selected="${modo === 'entrar'}">Entrar</button></div>
    ${modo === 'crear' ? `<form class="f-registro">
      <div class="campo"><label>Tu nombre<input name="nombre" autocomplete="name" required maxlength="60"></label></div>
      <div class="campo"><label>Tu correo<input type="email" name="mail" autocomplete="email" required></label></div>
      <div class="campo"><label>Clave (8 caracteres mínimo)<input type="password" name="clave" autocomplete="new-password" minlength="8" required></label></div>
      <input name="web" tabindex="-1" autocomplete="off" class="trampa" aria-hidden="true">
      <button class="pri" type="submit" style="width:100%">Crear mi cuenta</button></form>`
    : `<form class="f-login"><div class="campo"><label>Tu correo<input type="email" name="mail" autocomplete="username" required></label></div>
      <div class="campo"><label>Clave<input type="password" name="clave" autocomplete="current-password" minlength="6" required></label></div>
      <button class="pri" type="submit" style="width:100%">Entrar</button></form>
      <button type="button" class="olvido" style="width:100%;margin-top:8px;background:none;border:0;color:var(--mut)">Olvidé mi clave</button>`}
    <p class="msg" aria-live="polite">${esc(errorSync)}</p>
    <button type="button" class="probar-sin">Probar sin cuenta →</button>`;
  const f = dest.querySelector('form'), msg = dest.querySelector('.msg');
  dest.querySelectorAll('[data-modo]').forEach(t => t.addEventListener('click', () => formLogin(dest, t.dataset.modo)));
  dest.querySelector('.probar-sin').addEventListener('click', () => $('#t-nuevo').click());
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const boton = f.querySelector('button.pri'); boton.disabled = true;
    msg.textContent = modo === 'crear' ? 'Creando tu cuenta…' : 'Entrando…';
    const lento = setTimeout(() => { msg.textContent = 'Está tardando más de lo normal… revisa tu internet. Si sigue así, recarga la página.'; }, 12000);
    try {
      if (modo === 'crear') { await Nube.registrar(f.nombre.value.trim(), f.mail.value.trim(), f.clave.value, f.web.value); rastrear('registro', 'inicio'); }
      else { await Nube.entrar(f.mail.value.trim(), f.clave.value); rastrear('login'); }
      await alEntrar();
      if (modo === 'crear') avisar('¡Cuenta creada! Tus análisis quedan guardados en tu cuenta.');
    } catch (err) { msg.textContent = err.message; }
    clearTimeout(lento); boton.disabled = false;
  });
  const olvido = dest.querySelector('.olvido');
  if (olvido) olvido.addEventListener('click', async () => {
    const mail = f.mail.value.trim();
    if (!mail) { msg.textContent = 'Escribe tu correo arriba y vuelve a tocar "Olvidé mi clave".'; f.mail.focus(); return; }
    try { await Nube.recuperarClave(mail); msg.textContent = 'Te enviamos un correo para crear una clave nueva.'; }
    catch (err) { msg.textContent = err.message; }
  });
}
function nombreInicio() { return esCliente() ? 'Mi perfil' : !usuarioNube ? 'Inicio' : esInvitado() ? 'Mis análisis' : 'Historial'; }
function aplicarModo() {
  document.body.classList.toggle('modo-cliente', esCliente());
  document.body.classList.toggle('modo-invitado', esInvitado());
  document.body.classList.toggle('modo-anonimo', !usuarioNube);
  $('#t-historial').lastChild.textContent = nombreInicio();
  if (!$('#p-historial').hidden) $('#sub').textContent = nombreInicio();
  $('#titulo-hist').textContent = esCliente() ? 'Mi perfil' : esInvitado() || !usuarioNube ? 'Mis análisis' : 'Clientes';
  if (esCliente() && !$('#p-nuevo').hidden) ir('historial');
}
let entrandoP = null;
function alEntrar() { if (!entrandoP) entrandoP = alEntrarReal().finally(() => { entrandoP = null; }); return entrandoP; }
async function alEntrarReal() {
  usuarioNube = await Nube.usuario();
  try { perfil = await Nube.miPerfil(); } catch (e) { perfil = null; }
  errorSync = '';
  aplicarModo(); await recargar(); pintarLista();
  pintarNube(); pintarCuenta();
  if (perfil && perfil.activo) sincronizarAhora();
}

function pintarNube() {
  const c = $('#nube');
  if (!Nube.configurada()) { c.hidden = true; return; }
  c.hidden = false;
  if (!nubeLista) { c.innerHTML = '<p class="msg" style="margin:0">Conectando con la nube…</p>'; return; }
  if (!usuarioNube) { formLogin(c); return; }
  if (!perfil || !perfil.activo) {
    c.innerHTML = `<b>Tu cuenta no tiene acceso al equipo</b><p class="ayuda" style="margin-bottom:0">Pídele al administrador que te agregue. Lo que guardes queda solo en este equipo.</p>`;
    return;
  }
  const cuando = ultimaSync ? ultimaSync.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) : null;
  c.innerHTML = `<div class="cab"><span><b>${esc(perfil.nombre || usuarioNube.email)}</b> <span class="tag">${ROL_TXT[perfil.rol]}</span></span>
    <button type="button" id="n-sync" ${sincronizando ? 'disabled' : ''} style="min-height:40px">Sincronizar</button></div>
    <p class="msg" id="n-msg" style="margin-bottom:0">${sincronizando ? 'Sincronizando…' : errorSync ? esc(errorSync) : cuando ? 'Al día · ' + cuando : 'Listo para sincronizar.'}</p>`;
  $('#n-sync').addEventListener('click', sincronizarAhora);
}

async function sincronizarAhora() {
  if (!usuarioNube || !perfil || !perfil.activo || sincronizando || !navigator.onLine) return;
  sincronizando = true; errorSync = ''; pintarNube();
  try {
    await Nube.sincronizar(BD, t => { const m = $('#n-msg'); if (m) m.textContent = t; }, { soloBajar: esCliente() });
    ultimaSync = new Date();
  } catch (e) { errorSync = e.message; }
  sincronizando = false;
  await recargar(); pintarLista(); pintarNube();
}
let temporizadorSync = null;
function sincronizarPronto() { clearTimeout(temporizadorSync); temporizadorSync = setTimeout(sincronizarAhora, 1500); }

// ---------- Pantalla Cuenta ----------
async function pintarCuenta() {
  const c = $('#cuenta');
  if (!Nube.configurada()) { c.innerHTML = '<div class="card">La sincronización no está configurada.</div>'; return; }
  if (!usuarioNube) { c.innerHTML = '<div class="card" id="cuenta-login"></div>'; formLogin($('#cuenta-login')); return; }
  const p = perfil || {};
  c.innerHTML = `
  ${recuperando ? `<div class="card ok"><h3 style="font-size:19px;margin-bottom:8px">Elige tu clave nueva</h3>
    <form id="f-recuperar"><div class="campo"><label>Clave nueva<input type="password" name="c1" minlength="8" autocomplete="new-password" required></label></div>
    <button class="pri" style="width:100%">Guardar clave</button></form><p class="msg" id="m-recuperar"></p></div>` : ''}
  <div class="card">
    <div class="cab"><h3 style="font-size:20px">Mi cuenta</h3>${p.rol ? `<span class="tag">${ROL_TXT[p.rol]}</span>` : ''}</div>
    <p class="ayuda">${esc(usuarioNube.email)}</p>
    ${p.id ? `<form id="f-nombre" class="campo"><label>Nombre<input name="nombre" value="${esc(p.nombre || '')}" maxlength="80"></label>
      <button style="margin-top:8px;width:100%">Guardar nombre</button></form>` : ''}
    <form id="f-clave"><div class="campo"><label>Clave nueva<input type="password" name="c1" minlength="8" autocomplete="new-password" required></label></div>
      <div class="campo"><label>Repite la clave<input type="password" name="c2" minlength="8" autocomplete="new-password" required></label></div>
      <button style="width:100%">Cambiar mi clave</button></form>
    <p class="msg" id="m-cuenta" aria-live="polite"></p>
    <button type="button" id="b-salir" style="width:100%;margin-top:6px">Cerrar sesión</button>
    <p class="ayuda" style="margin:10px 0 0;text-align:center">Estudio Dueik · versión ${VERSION_APP}</p>
  </div>
  ${puedeAdministrar() ? `<div class="card"><h3 style="font-size:20px;margin-bottom:4px">Equipo</h3>
    <p class="ayuda">Administradores gestionan el equipo y pueden borrar fichas. Barberos analizan y editan, sin borrar.</p>
    <div id="equipo-lista"><p class="msg">Cargando…</p></div></div>
  <div class="card gris"><h3 style="font-size:19px;margin-bottom:8px">Agregar usuario</h3>
    <form id="f-nuevo-u">
      <div class="campo"><label>Nombre<input name="nombre" required maxlength="80"></label></div>
      <div class="campo"><label>Correo<input name="email" type="email" required autocomplete="off"></label></div>
      <div class="campo"><span class="lbl">Rol</span><div class="seg"><button type="button" data-rolnuevo="barbero" aria-pressed="true">Barbero</button><button type="button" data-rolnuevo="admin" aria-pressed="false">Administrador</button></div></div>
      <div class="campo"><label>Clave temporal (mín. 8)<input name="clave" type="text" minlength="8" required autocomplete="off"></label></div>
      <button class="pri" style="width:100%">Crear usuario</button>
    </form><p class="msg" id="m-nuevo-u" aria-live="polite"></p>
    <p class="ayuda" style="margin-bottom:0">Entrégale el correo y la clave temporal; la persona la cambia en Cuenta → Cambiar mi clave.</p></div>` : ''}`;

  const m = $('#m-cuenta');
  if ($('#f-recuperar')) $('#f-recuperar').addEventListener('submit', async e => {
    e.preventDefault();
    try { await Nube.cambiarClave(e.target.c1.value); recuperando = false; pintarCuenta(); $('#m-cuenta').textContent = 'Clave actualizada.'; }
    catch (err) { $('#m-recuperar').textContent = err.message; }
  });
  if ($('#f-nombre')) $('#f-nombre').addEventListener('submit', async e => {
    e.preventDefault();
    try { await Nube.cambiarNombre(e.target.nombre.value.trim()); perfil = await Nube.miPerfil(); m.textContent = 'Nombre guardado.'; pintarNube(); }
    catch (err) { m.textContent = err.message; }
  });
  $('#f-clave').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    if (f.c1.value !== f.c2.value) { m.textContent = 'Las claves no coinciden.'; return; }
    try { await Nube.cambiarClave(f.c1.value); f.reset(); m.textContent = 'Clave cambiada.'; }
    catch (err) { m.textContent = err.message; }
  });
  $('#b-salir').addEventListener('click', async () => { await Nube.salir(); usuarioNube = null; perfil = null; pintarNube(); pintarCuenta(); });

  if (puedeAdministrar()) {
    let rolNuevo = 'barbero';
    document.querySelectorAll('[data-rolnuevo]').forEach(b => b.addEventListener('click', () => {
      rolNuevo = b.dataset.rolnuevo;
      document.querySelectorAll('[data-rolnuevo]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    }));
    $('#f-nuevo-u').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target, mm = $('#m-nuevo-u'); mm.textContent = 'Creando…';
      try {
        const mail = f.email.value.trim(), clave = f.clave.value;
        await Nube.api('/api/usuarios', { accion: 'crear', nombre: f.nombre.value.trim(), email: mail, rol: rolNuevo, clave });
        f.reset(); mm.textContent = ''; mm.appendChild(credencial(mail, clave)); pintarEquipo();
      } catch (err) { mm.textContent = err.message; }
    });
    pintarEquipo();
    if (perfil.rol === 'super') { c.insertAdjacentHTML('beforeend', '<div class="card" id="uso-ia"></div>'); pintarUsoIA(); }
    c.insertAdjacentHTML('beforeend', '<div class="card" id="panel"></div>');
    pintarPanel();
  }
}

async function pintarEquipo() {
  const cont = $('#equipo-lista'); if (!cont) return;
  let lista = [];
  try { lista = await Nube.equipo(); } catch (e) { cont.innerHTML = `<p class="msg">${esc(e.message)}</p>`; return; }
  const fila = u => {
    const yo = u.id === perfil.id, bloqueado = u.rol === 'super' || yo, cli = u.rol === 'cliente' || u.rol === 'invitado';
    return `<div class="miembro" data-id="${esc(u.id)}">
      <div class="cab"><span><b>${esc(u.nombre || u.email)}</b>${yo ? ' <small class="ayuda">(tú)</small>' : ''}<br><small class="ayuda">${esc(u.email)}</small></span>
      <span class="tag" ${u.activo ? '' : 'style="opacity:.5"'}>${ROL_TXT[u.rol]}${u.activo ? '' : ' · inactivo'}</span></div>
      ${bloqueado ? '' : `<div class="acciones-m">
        ${cli ? '' : `<button type="button" data-acc="rol" data-rol="${u.rol === 'admin' ? 'barbero' : 'admin'}">Hacer ${u.rol === 'admin' ? 'barbero' : 'admin'}</button>`}
        <button type="button" data-acc="activo" data-val="${u.activo ? '0' : '1'}">${u.activo ? 'Desactivar' : 'Activar'}</button>
        <button type="button" data-acc="clave">Nueva clave</button>
        <button type="button" data-acc="borrar" class="no">Borrar</button></div>`}
    </div>`;
  };
  const eq = lista.filter(u => u.rol !== 'cliente' && u.rol !== 'invitado'), cl = lista.filter(u => u.rol === 'cliente'), inv = lista.filter(u => u.rol === 'invitado');
  cont.innerHTML = (eq.map(fila).join('') || '<p class="msg">Aún no hay más usuarios.</p>')
    + (cl.length ? `<h3 class="grupo" style="margin-top:18px">Clientes con acceso</h3>${cl.map(fila).join('')}` : '')
    + (inv.length ? `<h3 class="grupo" style="margin-top:18px">Invitados <small>(se registraron solos)</small></h3>${inv.map(fila).join('')}` : '');
  activarFilas(cont, pintarEquipo);
}
function activarFilas(cont, repintar) {
  cont.querySelectorAll('.miembro').forEach(fila => fila.querySelectorAll('[data-acc]').forEach(b => b.addEventListener('click', async () => {
    const id = fila.dataset.id, acc = b.dataset.acc;
    const cuerpo = { accion: acc, id };
    if (acc === 'rol') cuerpo.rol = b.dataset.rol;
    if (acc === 'activo') cuerpo.activo = b.dataset.val === '1';
    if (acc === 'clave') {
      if (!fila.querySelector('.f-clave-m')) {
        const f = document.createElement('form'); f.className = 'f-clave-m';
        f.innerHTML = '<input name="clave" type="text" minlength="8" required placeholder="Clave nueva (mín. 8)" autocomplete="off"><button class="pri">Guardar</button>';
        f.addEventListener('submit', async ev => {
          ev.preventDefault();
          try {
            const clave = f.clave.value; await Nube.api('/api/usuarios', { accion: 'clave', id, clave });
            const mail = (fila.querySelector('.cab small.ayuda') || fila.querySelector('.cab b') || {}).textContent || '';
            f.replaceWith(credencial(mail.trim(), clave));
          }
          catch (err) { alertaFila(fila, err.message); }
        });
        fila.appendChild(f); f.clave.focus();
      }
      return;
    }
    if (acc === 'borrar' && b.dataset.ok !== '1') { b.dataset.ok = '1'; b.textContent = 'Confirmar borrar'; return; }
    b.disabled = true;
    try { await Nube.api('/api/usuarios', cuerpo); repintar(); }
    catch (err) { b.disabled = false; alertaFila(fila, err.message); }
  })));
}
// ---------- Acceso del cliente (lo crea cualquier miembro del equipo desde el perfil del cliente) ----------
async function pintarAccesoCliente(c) {
  const cont = $('#acceso-cliente'); if (!cont) return;
  if (!usuarioNube) { cont.innerHTML = '<p class="msg" style="margin:0">Entra con tu cuenta para darle acceso al cliente.</p>'; return; }
  let cuentas = [];
  try { cuentas = (await Nube.equipo()).filter(u => u.rol === 'cliente' && u.cliente_clave === c.k); }
  catch (e) { cont.innerHTML = `<p class="msg" style="margin:0">${esc(e.message)}</p>`; return; }
  if (!$('#acceso-cliente') || clienteAbierto !== c.k) return;
  const repintar = () => pintarAccesoCliente(c);
  cont.innerHTML = `<h3 style="font-size:19px;margin-bottom:4px">Acceso del cliente</h3>
    <p class="ayuda">Con su cuenta, ${esc(c.nombre.split(' ')[0])} ve solo sus análisis y cortes probados, nunca los de otros clientes.</p>
    <div id="acceso-lista">${cuentas.map(u => `<div class="miembro" data-id="${esc(u.id)}"><div class="cab"><span><b>${esc(u.email)}</b></span><span class="tag" ${u.activo ? '' : 'style="opacity:.5"'}>${u.activo ? 'Activo' : 'Inactivo'}</span></div>
      <div class="acciones-m"><button type="button" data-acc="activo" data-val="${u.activo ? '0' : '1'}">${u.activo ? 'Desactivar' : 'Activar'}</button><button type="button" data-acc="clave">Nueva clave</button><button type="button" data-acc="borrar" class="no">Borrar</button></div></div>`).join('')}</div>
    ${cuentas.length ? '' : `<form id="f-acceso">
      <div class="campo"><label>Correo del cliente<input name="email" type="email" required autocomplete="off"></label></div>
      <div class="campo"><label>Clave temporal (mín. 8)<input name="clave" type="text" minlength="8" required autocomplete="off"></label></div>
      <button class="pri" style="width:100%">Crear acceso para ${esc(c.nombre.split(' ')[0])}</button></form>
      <p class="msg" id="m-acceso" aria-live="polite"></p>`}`;
  activarFilas($('#acceso-lista'), repintar);
  if ($('#f-acceso')) $('#f-acceso').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target, m = $('#m-acceso'); m.textContent = 'Creando…';
    try {
      await Nube.api('/api/usuarios', { accion: 'crear', rol: 'cliente', nombre: c.nombre, cliente_clave: c.k, email: f.email.value.trim(), clave: f.clave.value });
      const datos = `Estudio Dueik\n${location.origin}\nCorreo: ${f.email.value.trim()}\nClave: ${f.clave.value}`;
      await repintar();
      cont.appendChild(credencial(f.email.value.trim(), f.clave.value));
      if (c.telefono) { const w = whatsapp(c.telefono); if (w) { const a = document.createElement('a'); a.className = 'btn'; a.style.width = '100%'; a.target = '_blank'; a.rel = 'noopener'; a.href = w + '?text=' + encodeURIComponent(datos); a.textContent = 'Enviar acceso por WhatsApp'; cont.appendChild(a); } }
    } catch (err) { m.textContent = err.message; }
  });
}
// ---------- Claves: ojo para ver lo escrito, generador y tarjeta para entregar la clave ----------
function claveAzar() {
  const L = 'abcdefghjkmnpqrstuvwxyz', N = '23456789', a = new Uint32Array(10); crypto.getRandomValues(a);
  const t = [...a].map((v, i) => (i % 3 === 2 ? N[v % N.length] : L[v % L.length]));
  t[0] = t[0].toUpperCase(); return t.join('');
}
function credencial(mail, clave) {
  const d = document.createElement('div'); d.className = 'credencial';
  const txt = `Estudio Dueik\n${location.origin}\nCorreo: ${mail}\nClave: ${clave}`;
  d.innerHTML = `<b>Listo. Entrega estos datos ahora</b><span>Correo: <code>${esc(mail)}</code></span><span>Clave: <code>${esc(clave)}</code></span>
    <small>Por seguridad la clave no queda guardada en ninguna parte: después no se puede volver a ver, solo cambiar.</small>
    <div class="acciones-m"><button type="button" data-c="copiar">Copiar</button><button type="button" data-c="compartir">Enviar</button></div>`;
  d.querySelector('[data-c=copiar]').addEventListener('click', async () => { try { await navigator.clipboard.writeText(txt); avisar('Datos copiados'); } catch (_) { prompt('Copia:', txt); } });
  d.querySelector('[data-c=compartir]').addEventListener('click', async () => { try { if (navigator.share) await navigator.share({ text: txt }); else { await navigator.clipboard.writeText(txt); avisar('Datos copiados'); } } catch (_) {} });
  return d;
}
function mejorarClaves(raiz) {
  raiz.querySelectorAll('input[type=password]:not([data-ojo]), input[name=clave][type=text]:not([data-ojo])').forEach(inp => {
    inp.dataset.ojo = '1';
    const temporal = inp.type === 'text';
    if (temporal) inp.type = 'password';
    const caja = document.createElement('span'); caja.className = 'caja-clave';
    inp.parentNode.insertBefore(caja, inp); caja.appendChild(inp);
    const ojo = document.createElement('button'); ojo.type = 'button'; ojo.className = 'ojo'; ojo.setAttribute('aria-label', 'Mostrar clave');
    ojo.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
    ojo.addEventListener('click', () => { const ver = inp.type === 'password'; inp.type = ver ? 'text' : 'password'; ojo.classList.toggle('on', ver); ojo.setAttribute('aria-label', ver ? 'Ocultar clave' : 'Mostrar clave'); });
    caja.appendChild(ojo);
    if (temporal) {
      const gen = document.createElement('button'); gen.type = 'button'; gen.className = 'gen'; gen.textContent = 'Generar';
      gen.addEventListener('click', () => { inp.value = claveAzar(); inp.type = 'text'; ojo.classList.add('on'); });
      caja.appendChild(gen); caja.classList.add('con-gen');
    }
  });
}
new MutationObserver(() => mejorarClaves(document.body)).observe(document.body, { childList: true, subtree: true });
mejorarClaves(document.body);

function alertaFila(fila, txt) { let p = fila.querySelector('.msg.err'); if (!p) { p = document.createElement('p'); p.className = 'msg err'; fila.appendChild(p); } p.textContent = txt; }

async function iniciarNube() {
  if (!Nube.configurada()) { pintarCuenta(); return; }
  pintarNube();
  const espera = setTimeout(() => { if (!nubeLista) { nubeLista = true; errorSync = 'La nube tarda en responder; puedes seguir usando la app.'; pintarNube(); } }, 10000);
  try {
    usuarioNube = await Nube.usuario();
    if (usuarioNube) { try { perfil = await Nube.miPerfil(); } catch (e) { perfil = null; } }
    Nube.alCambiarSesion(async (u, evento) => {
      if (evento === 'PASSWORD_RECOVERY') { recuperando = true; usuarioNube = u; ir('cuenta'); pintarCuenta(); return; }
      const antes = usuarioNube; usuarioNube = u;
      if (!u) { perfil = null; aplicarModo(); await recargar(); pintarLista(); pintarNube(); pintarCuenta(); }
      else if (!antes) await alEntrar();
    });
  } catch (e) { errorSync = 'Sin conexión con la nube. Lo guardado queda en este equipo.'; }
  clearTimeout(espera); nubeLista = true; aplicarModo(); if (esCliente()) { await recargar(); pintarLista(); } pintarNube(); pintarCuenta();
  if (usuarioNube && perfil && perfil.activo) sincronizarAhora();
  addEventListener('online', sincronizarAhora);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sincronizarAhora(); });
}

// ===================== Probador de cortes con IA =====================
// Pruebas generadas en esta sesión, separadas por foto frontal (cada cliente tiene las suyas)
const pruebasPorFoto = new WeakMap();
function pruebasDe(foto) { if (!pruebasPorFoto.has(foto)) pruebasPorFoto.set(foto, {}); return pruebasPorFoto.get(foto); }
function aBase64(blob) { return new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); }); }
// El modelo gratuito acepta fotos de menos de 512 px por lado
async function fotoParaIA(lado = 496) {
  const s = cur.src.frontal, k = Math.min(1, lado / Math.max(s.width, s.height)), c = document.createElement('canvas');
  c.width = Math.round(s.width * k); c.height = Math.round(s.height * k);
  c.getContext('2d').drawImage(s, 0, 0, c.width, c.height);
  return { imagen: await aBase64(await new Promise(ok => c.toBlob(ok, 'image/jpeg', .92))), ancho: s.width, alto: s.height };
}
// ---------- Respaldo gratis: Qwen-Image-Edit (Apache 2.0) en demos públicas de Hugging Face ----------
// Lo pide el propio celular, así que usa el cupo gratis de GPU de ese celular (unas 2-3 pruebas al día),
// no el de la barbería. Se usa solo cuando el servidor se quedó sin cupo o falló.
let gradioRest = null;
async function qwenGratis(descripcion, avance) {
  gradioRest = gradioRest || await import('./gradio-rest.mjs');
  const { ESPACIOS_QWEN, editarConGradio, textoQwen } = gradioRest;
  const { imagen } = await fotoParaIA(768);
  const foto = await (await fetch('data:image/jpeg;base64,' + imagen)).blob();
  const errores = [];
  // 1) Directo desde el celular (usa el cupo gratis de GPU de este celular)
  for (const espacio of ESPACIOS_QWEN) {
    try {
      avance('Probando con Qwen (gratis)…');
      const url = await editarConGradio(espacio, foto, textoQwen(descripcion));
      const blob = await (await fetch(url)).blob();
      rastrear('ia_gratis', 'Qwen (celular) · ' + new URL(espacio.host).hostname.split('.')[0]);
      return blob;
    } catch (e) {
      errores.push(e.message); console.warn('Qwen', espacio.host, e);
      if (e.cupo) break;
    }
  }
  rastrear('ia_gratis', ('Qwen celular falló: ' + errores.join(' | ')).slice(0, 118));
  // 2) Desde el servidor (por si el celular no puede conectarse directo)
  try {
    avance('Probando con Qwen desde el servidor…');
    const j = await Nube.api('/api/qwen', { imagen, corte: descripcion });
    return await (await fetch('data:image/jpeg;base64,' + j.imagen)).blob();
  } catch (e) {
    throw new Error(e.status === 429 || errores.some(x => /cupo|quota|GPU/i.test(x))
      ? 'Se acabaron las pruebas gratis de hoy (también las de respaldo). Vuelven a las 21:00.'
      : 'No se pudo generar el corte con el respaldo gratis. Intenta de nuevo más tarde.');
  }
}

// ---------- Mantener la cara original ----------
// La IA cambia el pelo; después se pone encima la cara original (ojos, nariz, boca, mejillas, mandíbula),
// alineada con la malla facial. Así la cara queda idéntica y no puede aparecer barba.
const OVALO = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
const ANCLAS = [33, 133, 362, 263, 1, 61, 291, 152, 168];
function similitud(a, b) {   // transforma puntos a → b (escala, giro, traslado) por mínimos cuadrados
  const n = a.length; let ax = 0, ay = 0, bx = 0, by = 0;
  for (let i = 0; i < n; i++) { ax += a[i][0]; ay += a[i][1]; bx += b[i][0]; by += b[i][1]; }
  ax /= n; ay /= n; bx /= n; by /= n;
  let sxx = 0, sxy = 0, va = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i][0] - ax, y = a[i][1] - ay, u = b[i][0] - bx, v = b[i][1] - by;
    sxx += x * u + y * v; sxy += x * v - y * u; va += x * x + y * y;
  }
  const p = sxx / va, q = sxy / va;   // [p -q; q p]
  return { a: p, b: q, c: -q, d: p, e: bx - (p * ax - q * ay), f: by - (q * ax + p * ay) };
}
async function mallaDe(src) {
  const mp = await mediapipe(), cv = lienzoAnalisis(src), k = src.width / cv.width;
  const r = mp.cara.detect(cv);
  if (!r.faceLandmarks || !r.faceLandmarks.length) return null;
  return r.faceLandmarks[0].map(p => [p.x * cv.width * k, p.y * cv.height * k]);
}
async function conservarCara(blobGen) {
  try {
    const orig = cur.src.frontal, gen = await createImageBitmap(blobGen);
    const [lo, lg] = await Promise.all([mallaDe(orig), mallaDe(gen)]);
    if (!lo || !lg) return blobGen;
    const T = similitud(ANCLAS.map(i => lo[i]), ANCLAS.map(i => lg[i]));
    const W = gen.width, H = gen.height;
    const ap = ([x, y]) => [T.a * x + T.c * y + T.e, T.b * x + T.d * y + T.f];
    // Máscara: óvalo de la cara desde un poco sobre las cejas hacia abajo (la frente queda libre para flequillos)
    const cx = lo.reduce((s, p) => s + p[0], 0) / lo.length, cy = lo.reduce((s, p) => s + p[1], 0) / lo.length;
    const cejaY = Math.min(lo[105][1], lo[334][1], lo[70][1], lo[300][1]);
    const alto = Math.abs(lo[152][1] - lo[168][1]) || 1, tope = cejaY - alto * 0.06;
    const poli = OVALO.map(i => { const p = lo[i]; return [cx + (p[0] - cx) * 0.96, Math.max(tope, cy + (p[1] - cy) * 0.97)]; }).map(ap);
    const red = 8, m = document.createElement('canvas');           // máscara a baja resolución = bordes suaves
    m.width = Math.ceil(W / red); m.height = Math.ceil(H / red);
    const gm = m.getContext('2d'); gm.fillStyle = '#fff'; gm.beginPath();
    poli.forEach(([x, y], i) => (i ? gm.lineTo(x / red, y / red) : gm.moveTo(x / red, y / red))); gm.closePath(); gm.fill();
    const cara = document.createElement('canvas'); cara.width = W; cara.height = H;
    const gc = cara.getContext('2d');
    gc.setTransform(T.a, T.b, T.c, T.d, T.e, T.f); gc.drawImage(orig, 0, 0); gc.setTransform(1, 0, 0, 1, 0, 0);
    gc.globalCompositeOperation = 'destination-in'; gc.imageSmoothingEnabled = true; gc.imageSmoothingQuality = 'high';
    gc.drawImage(m, 0, 0, W, H); gc.globalCompositeOperation = 'source-over';
    const out = document.createElement('canvas'); out.width = W; out.height = H;
    const go = out.getContext('2d'); go.drawImage(gen, 0, 0);
    // 1) El pelo nuevo que cae sobre la cara (flequillo, mechones) queda delante de la cara original.
    //    En hombres solo sobre la línea de los ojos, para que nunca pase una barba.
    const mp = await mediapipe(), pelo = mascaraPelo(mp, gen, W, H).a;
    const ojosY = Math.min(lg[33][1], lg[263][1], lg[133][1], lg[362][1]), hombre = cur.pelo.sexo !== 'mujer';
    const cd = gc.getImageData(0, 0, W, H), c4 = cd.data, gd = go.getImageData(0, 0, W, H).data;
    for (let y = 0; y < H; y++) {
      const lim = hombre ? Math.min(1, Math.max(0, (ojosY - y) / (alto * 0.08 * Math.hypot(T.a, T.b) + 1))) : 1;
      for (let x = 0; x < W; x++) { const i = y * W + x; if (c4[i * 4 + 3]) c4[i * 4 + 3] *= 1 - (pelo[i] / 255) * lim; }
    }
    // 2) Igualar luz y tono de la cara original con la imagen nueva (zona de piel común)
    let so = [0, 0, 0], sg = [0, 0, 0], n = 0;
    for (let i = 0; i < W * H; i += 3) if (c4[i * 4 + 3] > 230) { for (let k = 0; k < 3; k++) { so[k] += c4[i * 4 + k]; sg[k] += gd[i * 4 + k]; } n++; }
    if (n > 200) {
      const gan = so.map((v, k) => Math.min(1.12, Math.max(0.88, sg[k] / Math.max(1, v))));
      for (let i = 0; i < W * H; i++) if (c4[i * 4 + 3]) for (let k = 0; k < 3; k++) c4[i * 4 + k] = c4[i * 4 + k] * gan[k];
    }
    gc.putImageData(cd, 0, 0);
    go.drawImage(cara, 0, 0);
    return await new Promise(ok => out.toBlob(b => ok(b || blobGen), 'image/jpeg', 0.92));
  } catch (e) { console.warn('No se pudo conservar la cara', e); return blobGen; }
}

// ---------- Dictado por voz ----------
function activarDictado(boton, campo, msg) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, escuchando = false, base = '';
  boton.addEventListener('click', () => {
    if (!SR) {
      campo.focus();
      msg.textContent = 'Toca el micrófono de tu teclado para dictar (este navegador no permite dictado directo).';
      return;
    }
    if (escuchando && rec) { rec.stop(); return; }
    try {
      rec = new SR(); rec.lang = 'es-CL'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
      base = campo.value.trim() ? campo.value.trim() + ' ' : '';
      rec.onstart = () => { escuchando = true; boton.setAttribute('aria-pressed', 'true'); msg.textContent = 'Te escucho… describe el corte.'; };
      rec.onresult = ev => {
        let txt = '';
        for (let i = 0; i < ev.results.length; i++) txt += ev.results[i][0].transcript;
        campo.value = (base + txt).slice(0, 300);
      };
      rec.onerror = ev => {
        msg.textContent = ev.error === 'not-allowed' || ev.error === 'service-not-allowed'
          ? 'Permite el micrófono para este sitio, o usa el micrófono del teclado.'
          : ev.error === 'no-speech' ? 'No se escuchó nada. Toca de nuevo y habla.' : 'No se pudo dictar. Usa el micrófono del teclado.';
      };
      rec.onend = () => { escuchando = false; boton.setAttribute('aria-pressed', 'false'); if (/escucho/.test(msg.textContent)) msg.textContent = campo.value ? 'Listo. Revisa el texto y toca Probar.' : ''; };
      rec.start();
    } catch (e) { msg.textContent = 'No se pudo usar el micrófono. Usa el micrófono del teclado.'; }
  });
}

// ---------- Color de pelo (sin IA: solo cambia el color, el corte queda igual) ----------
const COLORES = [
  ['natural', 'Natural', null], ['negro', 'Negro', '#17130f'], ['castOscuro', 'Castaño oscuro', '#3b2519'], ['castano', 'Castaño', '#5c3a24'],
  ['castClaro', 'Castaño claro', '#8a5c3a'], ['chocolate', 'Chocolate', '#4a2a1e'], ['caoba', 'Caoba', '#6e2a1f'], ['cobrizo', 'Cobrizo', '#a8502a'],
  ['rubioOscuro', 'Rubio oscuro', '#9c7a4f'], ['miel', 'Rubio miel', '#c0914f'], ['rubio', 'Rubio', '#d9b878'], ['platinado', 'Platinado', '#e9e3d3'],
  ['gris', 'Gris', '#9b9b9b'], ['rojo', 'Rojo', '#a3161f'], ['rosado', 'Rosado', '#d97ea4'], ['violeta', 'Violeta', '#6a3d9a'], ['azul', 'Azul', '#2c4fa3'],
];
function nombrePrueba(id) {
  return id.split('__').map(x => x.startsWith('color-') ? 'Color ' + ((COLORES.find(c => c[0] === x.slice(6)) || [, x.slice(6)])[1]).toLowerCase()
    : (CORTES[x] || { n: x.replace(/^otro-/, '').replace(/-/g, ' ') }).n).join(' + ');
}
async function teñir(blob, hex) {
  const img = await createImageBitmap(blob), k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const W = Math.round(img.width * k), H = Math.round(img.height * k);
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const go = out.getContext('2d'); go.drawImage(img, 0, 0, W, H);
  const mp = await mediapipe(), { a, fraccion } = mascaraPelo(mp, out, W, H);
  if (fraccion < 0.01) throw new Error('No se encontró pelo en la foto para cambiarle el color.');
  // Proteger cejas, ojos y piel: nada dentro de la cara (de las cejas hacia abajo) se tiñe
  try {
    const cvA = lienzoAnalisis(out), rr = mp.cara.detect(cvA);
    if (rr.faceLandmarks && rr.faceLandmarks.length) {
      const L = rr.faceLandmarks[0].map(q => [q.x * W, q.y * H]);
      const cx = L.reduce((t, q) => t + q[0], 0) / L.length, cy = L.reduce((t, q) => t + q[1], 0) / L.length;
      const tope = Math.min(L[105][1], L[334][1], L[70][1], L[300][1]) - Math.abs(L[152][1] - L[168][1]) * 0.08;
      const pc = document.createElement('canvas'); pc.width = W; pc.height = H;
      const gp = pc.getContext('2d'); gp.fillStyle = '#fff'; gp.beginPath();
      OVALO.forEach((i, j) => { const q = L[i], x = cx + (q[0] - cx) * 0.9, y = Math.max(tope, cy + (q[1] - cy) * 0.94); j ? gp.lineTo(x, y) : gp.moveTo(x, y); });
      gp.closePath(); gp.fill();
      const pd = gp.getImageData(0, 0, W, H).data, pa = new Float32Array(W * H);
      for (let i = 0; i < pa.length; i++) pa[i] = pd[i * 4 + 3];
      desenfocarAlfa(pa, W, H, Math.max(2, Math.round(Math.max(W, H) / 250)));
      for (let i = 0; i < a.length; i++) a[i] *= 1 - pa[i] / 255;
    }
  } catch (e) { console.warn('Sin protección de cara', e); }
  const id = go.getImageData(0, 0, W, H), d = id.data;
  // Luminancia media del pelo actual
  let suma = 0, n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] > 200) { suma += 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; n++; }
  const media = n ? suma / n : 80;
  const tr = parseInt(hex.slice(1, 3), 16), tg = parseInt(hex.slice(3, 5), 16), tb = parseInt(hex.slice(5, 7), 16);
  const tY = 0.299 * tr + 0.587 * tg + 0.114 * tb, tCb = -0.1687 * tr - 0.3313 * tg + 0.5 * tb, tCr = 0.5 * tr - 0.4187 * tg - 0.0813 * tb;
  const gam = tY > media ? 0.72 : 0.6;   // aclarar: conserva más textura; oscurecer: la comprime
  for (let i = 0; i < a.length; i++) {
    const al = a[i] / 255; if (al < 0.01) continue;
    const j = i * 4, R = d[j], G = d[j + 1], B = d[j + 2];
    const Y = 0.299 * R + 0.587 * G + 0.114 * B, Cb = -0.1687 * R - 0.3313 * G + 0.5 * B, Cr = 0.5 * R - 0.4187 * G - 0.0813 * B;
    // Nueva luz: mismo patrón de mechones y brillos, llevado al tono del color elegido
    let nY = tY * Math.pow((Y + 6) / (media + 6), gam);
    nY = nY > 225 ? 225 + (nY - 225) * 0.35 : nY;
    // Color: el del tinte, menos saturado en brillos y un poco del original para variación natural
    const brillo = Math.max(0, (nY - tY) / (256 - tY)), sat = 1 - 0.35 * brillo;
    const nCb = tCb * sat * 0.88 + Cb * 0.12, nCr = tCr * sat * 0.88 + Cr * 0.12;
    const r2 = nY + 1.402 * nCr, g2 = nY - 0.3441 * nCb - 0.7141 * nCr, b2 = nY + 1.772 * nCb;
    const f = al * 0.96;
    d[j] = R + (r2 - R) * f; d[j + 1] = G + (g2 - G) * f; d[j + 2] = B + (b2 - B) * f;
  }
  go.putImageData(id, 0, 0);
  return new Promise((ok, mal) => out.toBlob(b => (b ? ok(b) : mal(new Error('No se pudo crear la imagen.'))), 'image/jpeg', 0.93));
}

let tabProbador = 'cortes';
// ---------- Pantalla de carga: el poste de barbero se llena de abajo hacia arriba mientras gira ----------
const POSTE_CARGA = `<div class="poste-carga" aria-hidden="true"><span class="pc-bola"></span><span class="pc-tapa"></span>
  <div class="pc-tubo"><div class="pc-llenado"><div class="pc-franjas"></div></div><div class="pc-brillo"></div></div>
  <span class="pc-tapa"></span><b class="pc-pct">0 %</b></div>`;
let cargaT = null;
function iniciarCarga(segundos, seguir = false) {
  const c = $('#cargando'); if (!c) return;
  const ll = c.querySelector('.pc-llenado'), pt = c.querySelector('.pc-pct');
  clearInterval(cargaT);
  const inicio = Date.now(), base = seguir ? (parseFloat(ll.style.height) || 0) : 0;
  if (!seguir) { ll.style.transition = 'none'; ll.style.height = '0%'; ll.offsetHeight; ll.style.transition = ''; }
  c.hidden = false;
  // Avanza rápido al principio y cada vez más lento, sin llegar al 100 % hasta que la imagen esté lista
  cargaT = setInterval(() => {
    const t = (Date.now() - inicio) / 1000, p = base + (94 - base) * (1 - Math.exp(-t / (segundos / 2.2)));
    ll.style.height = p.toFixed(1) + '%'; pt.textContent = Math.floor(p) + ' %';
  }, 120);
}
function terminarCarga() {
  const c = $('#cargando'); if (!c) return;
  clearInterval(cargaT);
  const ll = c.querySelector('.pc-llenado'), pt = c.querySelector('.pc-pct');
  if (ll) { ll.style.height = '100%'; pt.textContent = '100 %'; }
  setTimeout(() => { c.hidden = true; }, 380);
}
function calidadIA() { try { return localStorage.getItem('calidadIA') || 'rapida'; } catch (_) { return 'rapida'; } }

function mostrarProbador() {
  const r = cur.res, mujer = cur.pelo.sexo === 'mujer';
  const pruebas = pruebasDe(cur.src.frontal);
  const yaProbado = id => pruebas[id] || cur.fotos['prueba-' + id];
  const chip = (id, tipo) => `<button type="button" class="corte ${tipo}" data-corte="${id}">${tipo === 'si' ? '✓ ' : tipo === 'no' ? '✕ ' : ''}${esc(CORTES[id].n)}${yaProbado(id) ? ' •' : ''}</button>`;
  const pro = calidadIA() === 'pro';
  $('#p-probador').innerHTML = `
    <div class="pv-visor">
      <div class="comparar" id="comparar">
        <img id="img-antes" alt="Foto original">
        <div class="despues" id="despues" hidden><img id="img-despues" alt="Con el cambio"></div>
        <input type="range" min="0" max="100" value="50" id="deslizar" aria-label="Comparar antes y después" hidden>
        <div class="cargando" id="cargando" hidden>${POSTE_CARGA}<b id="txt-cargando">Generando corte…</b></div>
        <span class="et et-a" hidden id="et-a">Antes</span><span class="et et-d" hidden id="et-d">Después</span>
        <div class="pv-flot" id="acc-prueba" hidden><button type="button" id="b-original">Original</button><button type="button" class="pri" id="b-guardar-prueba">Guardar</button></div>
      </div>
      <div class="pv-barra">
        <p class="msg" id="msg-probador" aria-live="polite">${esc($('#nombre').value.trim())} · ${{ hombre: 'hombre', mujer: 'mujer' }[cur.pelo.sexo] || 'sin sexo indicado'} · ${esc(r.forma.toLowerCase())}</p>
        <button type="button" class="sw" id="sw-calidad" role="switch" aria-checked="${pro}" aria-label="Alta calidad de la IA"><span id="sw-txt">${pro ? 'Alta calidad' : 'Baja calidad'}</span><span class="riel"></span></button>
      </div>
      <div class="pv-tabs" role="tablist">
        <button type="button" role="tab" data-pvtab="cortes" aria-selected="${tabProbador === 'cortes'}">Cortes</button>
        <button type="button" role="tab" data-pvtab="color" aria-selected="${tabProbador === 'color'}">Color</button>
        <button type="button" role="tab" data-pvtab="otro" aria-selected="${tabProbador === 'otro'}">Describir</button>
      </div>
    </div>
    <div class="pv-panel" data-panel="cortes" ${tabProbador === 'cortes' ? '' : 'hidden'}>
      ${mujer ? `<div class="seg mini" id="seg-largo-p">${OPC.deseado.map(o => `<button type="button" data-largop="${o[0]}" aria-pressed="${cur.pelo.deseado === o[0]}">${o[1]}</button>`).join('')}</div>` : ''}
      <div id="lista-cortes"></div>
    </div>
    <div class="pv-panel" data-panel="color" ${tabProbador === 'color' ? '' : 'hidden'}>
      <div class="colores" id="colores">${COLORES.map(([k, n, h]) => `<button type="button" class="color" data-color="${k}" aria-pressed="${k === 'natural'}"><i style="${h ? 'background:' + h : ''}" class="${h ? '' : 'nat'}"></i><span>${n}</span></button>`).join('')}</div>
      <p class="leyenda">Se aplica sobre lo que estás viendo: la foto original o el último corte.</p>
    </div>
    <div class="pv-panel" data-panel="otro" ${tabProbador === 'otro' ? '' : 'hidden'}>
      <form id="f-otro"><div class="fila-voz"><textarea id="otro" rows="2" placeholder="${mujer ? 'Ej.: melena a los hombros con capas y flequillo cortina' : 'Ej.: mullet moderno con degradado bajo y textura arriba'}" maxlength="300" aria-label="Describe el corte"></textarea>
        <button type="button" id="b-hablar" class="mic" aria-label="Dictar el corte con la voz" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button></div>
        <p class="msg" id="msg-voz"></p>
        <button class="pri" style="width:100%">Probar</button></form>
    </div>
    <button type="button" id="b-volver-ficha" class="pv-volver">← Volver a la ficha</button>`;
  const pintarCortes = () => {
    const sug = sugerenciasCorte(r, { sexo: cur.pelo.sexo, largo: mujer ? cur.pelo.deseado : null });
    $('#lista-cortes').innerHTML = `
      <p class="leyenda"><b class="v">✓ le favorece</b> · <b class="r">✕ no le favorece</b> · otros</p>
      <div class="cortes">${sug.si.map(i => chip(i, 'si')).join('')}${sug.no.map(i => chip(i, 'no')).join('')}${sug.otros.map(i => chip(i, '')).join('')}</div>`;
  };
  pintarCortes();
  $('#img-antes').src = urlFoto('frontal');
  let actual = null, base = null, ocupado = false;   // actual: lo que se ve; base: corte sobre el que se aplica el color
  const rango = $('#deslizar'), desp = $('#despues'), comp = $('#comparar');
  const fijar = v => { desp.style.clipPath = `inset(0 0 0 ${v}%)`; comp.style.setProperty('--x', v + '%'); };
  rango.addEventListener('input', () => fijar(rango.value));
  const marcarColor = k => document.querySelectorAll('[data-color]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.color === k)));
  const mostrar = (id, blob) => {
    actual = id;
    const img = $('#img-despues'); if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
    img.dataset.url = URL.createObjectURL(blob); img.src = img.dataset.url;
    desp.hidden = false; rango.hidden = false; $('#et-a').hidden = false; $('#et-d').hidden = false;
    rango.value = 50; fijar(50);
    $('#acc-prueba').hidden = false;
    const guardada = !!cur.fotos['prueba-' + id];
    $('#b-guardar-prueba').textContent = guardada ? 'Guardado ✓' : 'Guardar';
    $('#b-guardar-prueba').disabled = guardada;
  };
  const ocultar = () => { actual = null; desp.hidden = true; rango.hidden = true; $('#et-a').hidden = true; $('#et-d').hidden = true; $('#acc-prueba').hidden = true; };
  const bloquear = si => { ocupado = si; document.querySelectorAll('.corte, .color, #f-otro button').forEach(b => { b.disabled = si; }); };
  const probar = async (id, descripcion, nombre) => {
    if (ocupado) return;
    if (!usuarioNube || !perfil) { $('#msg-probador').textContent = 'Para probar cortes entra con tu cuenta (Historial o Cuenta). El color funciona sin cuenta.'; return; }
    $('#msg-probador').textContent = nombre; marcarColor('natural');
    const ya = yaProbado(id);
    if (ya) { base = id; mostrar(id, ya); return; }
    iniciarCarga(calidadIA() === 'pro' ? 25 : 14); $('#txt-cargando').textContent = `Probando ${nombre}…`;
    bloquear(true);
    try {
      let blob;
      try {
        const j = await Nube.api('/api/probar', { ...(await fotoParaIA()), corte: descripcion, calidad: calidadIA() });
        if (j.aviso) $('#msg-probador').textContent = nombre + ' · ' + j.aviso;
        const tipo = j.imagen.startsWith('iVBOR') ? 'image/png' : 'image/jpeg';
        blob = await (await fetch(`data:${tipo};base64,${j.imagen}`)).blob();
      } catch (e) {
        if (![429, 500, 502, 503, 504].includes(e.status)) throw e;   // sin cupo o falla del servidor → respaldo gratis
        iniciarCarga(40, true); blob = await qwenGratis(descripcion, t => { $('#txt-cargando').textContent = t; });
        $('#msg-probador').textContent = nombre + ' · se usó Qwen (respaldo gratis)';
      }
      $('#txt-cargando').textContent = 'Ajustando para mantener su cara…';
      const final = await conservarCara(blob);
      pruebas[id] = final; base = id; mostrar(id, final);
      const b = document.querySelector(`[data-corte="${id}"]`); if (b && !b.textContent.endsWith('•')) b.textContent += ' •';
    } catch (err) { $('#msg-probador').textContent = err.message; }
    terminarCarga(); bloquear(false);
  };
  const colorear = async k => {
    if (ocupado) return;
    marcarColor(k);
    if (k === 'natural') { if (base && yaProbado(base)) mostrar(base, yaProbado(base)); else ocultar(); $('#msg-probador').textContent = base ? nombrePrueba(base) : ''; return; }
    const id = (base ? base + '__' : '') + 'color-' + k, nombre = nombrePrueba(id);
    $('#msg-probador').textContent = nombre;
    const ya = yaProbado(id); if (ya) { mostrar(id, ya); return; }
    const origen = base ? yaProbado(base) : cur.fotos.frontal;
    if (!origen) return;
    iniciarCarga(3); $('#txt-cargando').textContent = 'Cambiando el color…';
    bloquear(true);
    try {
      const hex = COLORES.find(c => c[0] === k)[2];
      const blob = await teñir(origen, hex);
      pruebas[id] = blob; mostrar(id, blob); rastrear('color', k);
    } catch (err) { $('#msg-probador').textContent = err.message || 'No se pudo cambiar el color.'; marcarColor('natural'); }
    terminarCarga(); bloquear(false);
  };
  const pp = $('#p-probador'); if (pp._clic) pp.removeEventListener('click', pp._clic);
  pp._clic = e => {
    const c = e.target.closest('[data-corte]'); if (c) { const id = c.dataset.corte; probar(id, CORTES[id].p, CORTES[id].n); return; }
    const co = e.target.closest('[data-color]'); if (co) { colorear(co.dataset.color); return; }
    const t = e.target.closest('[data-pvtab]');
    if (t) {
      tabProbador = t.dataset.pvtab;
      document.querySelectorAll('[data-pvtab]').forEach(b => b.setAttribute('aria-selected', String(b === t)));
      document.querySelectorAll('.pv-panel').forEach(p => { p.hidden = p.dataset.panel !== tabProbador; });
      return;
    }
    const l = e.target.closest('[data-largop]');
    if (l) { cur.pelo.deseado = l.dataset.largop; document.querySelectorAll('[data-largop]').forEach(b => b.setAttribute('aria-pressed', String(b === l))); pintarCortes(); }
  };
  pp.addEventListener('click', pp._clic);
  $('#f-otro').addEventListener('submit', e => {
    e.preventDefault(); const t = $('#otro').value.trim(); if (!t) return;
    probar('otro-' + t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').slice(0, 30), t, t);
  });
  $('#b-original').addEventListener('click', () => { const v = Number(rango.value) >= 100 ? 0 : 100; rango.value = v; fijar(v); $('#b-original').textContent = v === 100 ? 'Nuevo' : 'Original'; });
  activarDictado($('#b-hablar'), $('#otro'), $('#msg-voz'));
  // Interruptor de calidad: tocar o deslizar
  const sw = $('#sw-calidad');
  const ponerCalidad = alta => {
    try { localStorage.setItem('calidadIA', alta ? 'pro' : 'rapida'); } catch (_) {}
    sw.setAttribute('aria-checked', String(alta)); $('#sw-txt').textContent = alta ? 'Alta calidad' : 'Baja calidad';
  };
  let x0 = null, movido = false;
  sw.addEventListener('pointerdown', e => { x0 = e.clientX; movido = false; });
  sw.addEventListener('pointerup', e => { if (x0 != null && Math.abs(e.clientX - x0) > 12) { movido = true; ponerCalidad(e.clientX > x0); } x0 = null; });
  sw.addEventListener('click', () => { if (movido) { movido = false; return; } ponerCalidad(sw.getAttribute('aria-checked') !== 'true'); });
  $('#b-guardar-prueba').addEventListener('click', async () => {
    if (!actual || !pruebas[actual]) return;
    cur.fotos['prueba-' + actual] = pruebas[actual];
    await guardar(true);
    $('#b-guardar-prueba').textContent = 'Guardado ✓'; $('#b-guardar-prueba').disabled = true;
  });
  $('#b-volver-ficha').addEventListener('click', () => mostrarFicha());
  ir('probador');
}

// ===================== Compartir / instalar la app =====================
$('#b-compartir-app').addEventListener('click', () => {
  let h = $('#hoja-compartir');
  if (!h) {
    h = document.createElement('div'); h.id = 'hoja-compartir'; h.className = 'hoja'; h.hidden = true;
    h.innerHTML = `<div class="hoja-fondo" data-cerrar></div><div class="hoja-caja" role="dialog" aria-label="Compartir Estudio Dueik">
      <span class="hoja-asa"></span><h3>Estudio Dueik</h3>
      <button type="button" class="hoja-op" id="op-instalar"><b>📲 Añadir como aplicación</b><small id="op-instalar-txt"></small></button>
      <div class="hoja-ios" id="op-ios" hidden><b>En iPhone o iPad:</b><ol><li>Abre este enlace en <b>Safari</b>.</li><li>Toca <b>Compartir</b> (el cuadrado con la flecha hacia arriba).</li><li>Elige <b>Agregar a inicio</b> y luego <b>Agregar</b>.</li></ol></div>
      <button type="button" class="hoja-op" id="op-enlace"><b>🔗 Compartir enlace</b><small>WhatsApp, mensajes, correo…</small></button>
      <button type="button" class="hoja-op" id="op-copiar"><b>📋 Copiar enlace</b><small>${esc(location.origin)}</small></button>
      <button type="button" data-cerrar style="width:100%;margin-top:6px">Cerrar</button></div>`;
    document.body.appendChild(h);
    h.addEventListener('click', e => { if (e.target.closest('[data-cerrar]')) h.hidden = true; });
    $('#op-instalar').addEventListener('click', async () => {
      if (esInstalada()) { avisar('Ya la estás usando como aplicación.'); return; }
      if (avisoInstalar) { if (await instalarApp()) { h.hidden = true; avisar('¡Listo! Quedó en tu pantalla de inicio.'); } return; }
      $('#op-ios').hidden = false;
      if (!esIOS()) $('#op-ios').innerHTML = '<b>En Android (Chrome):</b><ol><li>Toca los <b>⋮</b> arriba a la derecha.</li><li>Baja hasta el final del menú y toca <b>Instalar y crear acceso directo</b> (en versiones antiguas: <b>Agregar a la pantalla principal</b>).</li><li>Elige <b>Instalar</b>.</li></ol><small>Si tu Chrome no muestra esa opción: usa la app un minuto (toca un par de botones), recarga la página y vuelve a tocar <b>Añadir como aplicación</b>. Chrome habilita la instalación directa después de un rato de uso. También puedes actualizar Chrome desde Play Store.</small>';
    });
    $('#op-enlace').addEventListener('click', async () => {
      const url = location.origin + '/?ref=compartido'; rastrear('compartir_app');
      const texto = 'Estudio Dueik: visagismo, análisis de rostro y probador de cortes con IA. Ábrelo y agrégalo a tu pantalla de inicio (en iPhone: Safari → Compartir → Agregar a inicio).';
      try { if (navigator.share) { await navigator.share({ title: 'Estudio Dueik', text: texto, url }); h.hidden = true; return; } }
      catch (e) { if (e && e.name === 'AbortError') return; }
      copiarEnlace();
    });
    $('#op-copiar').addEventListener('click', () => { copiarEnlace(); h.hidden = true; });
  }
  $('#op-instalar-txt').textContent = esInstalada() ? 'Ya está instalada en este equipo' : avisoInstalar ? 'Se instala con un toque, sin tienda de apps' : esIOS() ? 'Te mostramos cómo en 3 pasos' : 'Queda en tu pantalla de inicio, sin tienda de apps';
  $('#op-ios').hidden = !(esIOS() && !esInstalada());
  h.hidden = false;
});
async function copiarEnlace() {
  const url = location.origin + '/?ref=compartido'; rastrear('compartir_app');
  try { await navigator.clipboard.writeText(url); avisar('Enlace copiado: ' + url); }
  catch (_) { prompt('Copia este enlace:', url); }
}
function avisar(txt) {
  let t = document.getElementById('toast-ok');
  if (!t) { t = document.createElement('div'); t.id = 'toast-ok'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = txt; t.hidden = false; clearTimeout(t._t); t._t = setTimeout(() => { t.hidden = true; }, 2600);
}

// ===================== Estadísticas (visitas y clics) =====================
function leerLS(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function ponerLS(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* nada */ } }
function visitante() {
  let id = leerLS('vis-id');
  if (!id) { id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)).slice(0, 36); ponerLS('vis-id', id); }
  return id;
}
function origenVisita() {
  let o = null; try { o = sessionStorage.getItem('vis-origen'); } catch (e) { /* nada */ }
  if (o) return o;
  const q = new URLSearchParams(location.search), ua = navigator.userAgent;
  const ref = (q.get('ref') || q.get('utm_source') || '').toLowerCase().slice(0, 40);
  let host = ''; try { host = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) { /* nada */ }
  if (host === location.hostname) host = '';
  o = ref ? ref
    : /instagram/i.test(ua) || /instagram/.test(host) ? 'instagram'
    : /FBAN|FBAV|FB_IAB/.test(ua) || /facebook|fb\.com/.test(host) ? 'facebook'
    : /tiktok|musical_ly|BytedanceWebview/i.test(ua) || /tiktok/.test(host) ? 'tiktok'
    : /whatsapp/.test(host) ? 'whatsapp'
    : /google\./.test(host) ? 'google'
    : host ? host.replace(/^www\./, '').slice(0, 40)
    : esInstalada() ? 'app instalada' : 'directo (WhatsApp, link copiado o escrito)';
  try { sessionStorage.setItem('vis-origen', o); } catch (e) { /* nada */ }
  return o;
}
const dispositivo = () => { const ua = navigator.userAgent; return /iPhone|iPod/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'iPad' : /Android/.test(ua) ? 'Android' : 'Computador'; };
function rastrear(tipo, detalle = '') {
  if (!Nube.configurada()) return;
  Nube.evento(tipo, { sesion: visitante(), origen: origenVisita(), dispositivo: dispositivo(), detalle: String(detalle || '').slice(0, 120) || null });
}
(function contarVisita() {
  let ya = null; try { ya = sessionStorage.getItem('vis-visita'); } catch (e) { /* nada */ }
  if (ya) return;
  setTimeout(() => {
    try { if (sessionStorage.getItem('vis-visita')) return; sessionStorage.setItem('vis-visita', '1'); } catch (e) { /* nada */ }
    rastrear('visita', location.pathname + (location.search ? location.search.slice(0, 60) : ''));
  }, 1500);
})();

// ===================== Uso de la IA (solo superusuario) =====================
const NEURONAS = { alta: 670, baja: 110, total: 10000 };   // aprox.: 15 pruebas en alta agotaron el cupo de un día
function horaCorta(iso) { return new Date(iso).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false }); }
function motivoCorto(t) {
  t = String(t || '');
  if (/10,000 neurons|daily free allocation|sin cupo/i.test(t) && !/Qwen/i.test(t)) return 'Cloudflare sin cupo gratis';
  if (/Qwen/i.test(t) && /GPU|cupo|quota/i.test(t)) return 'Qwen (Hugging Face) sin cupo de GPU';
  if (/Qwen/i.test(t)) return 'Qwen: ' + t.replace(/^.*?falló:\s*/, '').slice(0, 60);
  return t.slice(0, 70);
}
async function pintarUsoIA() {
  const cont = $('#uso-ia'); if (!cont) return;
  cont.innerHTML = '<h3 style="font-size:19px;margin:0">Uso de la IA <small style="font-weight:400;color:var(--mut)">(solo tú lo ves)</small></h3><p class="msg">Cargando…</p>';
  let u;
  try { u = await Nube.usoIA(); } catch (e) { cont.querySelector('.msg').textContent = e.message; return; }
  const usadas = u.alta * NEURONAS.alta + u.baja * NEURONAS.baja;
  const pct = u.agotado ? 100 : Math.min(100, Math.round(usadas / NEURONAS.total * 100));
  const resto = Math.max(0, NEURONAS.total - usadas);
  const prox = new Date(u.proximo), min = Math.max(0, Math.round((prox - Date.now()) / 60000));
  const falta = `${Math.floor(min / 60)} h ${min % 60} min`;
  const fila = (k, v, extra = '') => `<div class="pf"><span>${k}</span><b style="grid-column:2/4;text-align:right">${v}${extra}</b></div>`;
  cont.innerHTML = `<h3 style="font-size:19px;margin:0">Uso de la IA <small style="font-weight:400;color:var(--mut)">(solo tú lo ves)</small></h3>
    <h4 class="pt">Cupo gratis de hoy (Cloudflare)</h4>
    <div class="bar" style="height:12px;margin:0"><i style="width:${pct}%;background:${pct >= 100 ? 'var(--red)' : pct > 70 ? '#f59e0b' : '#22c55e'}"></i></div>
    <p style="margin:8px 0 0;font-size:14px">${u.agotado ? `<b>Agotado</b> desde las ${horaCorta(u.agotado)}.` : `Usado aprox. <b>${pct} %</b>. Quedan unas <b>${Math.floor(resto / NEURONAS.baja)}</b> pruebas en baja o <b>${Math.floor(resto / NEURONAS.alta)}</b> en alta.`}
      Se renueva a las <b>${horaCorta(u.proximo)}</b> (en ${falta}).</p>
    <h4 class="pt">Pruebas de hoy</h4>
    ${fila('Cloudflare alta calidad', u.alta)}${fila('Cloudflare baja calidad', u.baja)}${fila('Qwen gratis (respaldo)', u.qwen_ok, u.qwen_falla ? ` <small>· ${u.qwen_falla} fallidas</small>` : '')}${fila('Servicios de pago', u.pago)}${fila('Intentos sin resultado', u.sin_cupo)}
    <h4 class="pt">Quién las usó hoy</h4>
    ${(u.por_usuario || []).length ? u.por_usuario.map(x => fila(esc(x.quien), x.ok, ` <small>(${x.alta} alta${x.fallidas ? ` · ${x.fallidas} sin resultado` : ''})</small>`)).join('') : '<p class="ayuda" style="margin:0">Nadie ha probado cortes hoy.</p>'}
    <h4 class="pt">Últimos 14 días</h4>
    <div class="tabla-uso"><span>Día</span><span>Alta</span><span>Baja</span><span>Qwen</span><span>Sin res.</span>
      ${(u.dias || []).map(d => `<span>${d.dia.slice(8, 10)}/${d.dia.slice(5, 7)}</span><span>${d.alta}</span><span>${d.baja}</span><span>${d.qwen}</span><span>${d.sin_resultado}</span>`).join('')}</div>
    <h4 class="pt">Últimos problemas</h4>
    ${(u.errores || []).length ? u.errores.map(e => `<div class="error-ia"><b>${horaCorta(e.creado)}</b> ${esc(motivoCorto(e.detalle))}${e.quien ? ` <small>· ${esc(e.quien)}</small>` : ''}</div>`).join('') : '<p class="ayuda" style="margin:0">Sin problemas en los últimos 3 días.</p>'}
    <p class="ayuda" style="margin:12px 0 0">Cada prueba en <b>alta calidad</b> gasta lo mismo que unas 6 en baja. Para que nunca se acabe a mitad del día, después de 8 pruebas en alta la app pasa sola a baja calidad hasta la renovación.</p>
    <button type="button" id="b-uso-ia" style="width:100%;margin-top:10px">Actualizar</button>`;
  $('#b-uso-ia').addEventListener('click', pintarUsoIA);
}

// ===================== Panel (dashboard) para super y admin =====================
const NOMBRE_EVENTO = { visita: 'Visitas', registro: 'Cuentas creadas', login: 'Inicios de sesión', analisis: 'Análisis hechos', instalar: 'Instalaciones (botón)', instalada: 'Instalaciones', compartir_app: 'Veces compartido', ficha_pdf: 'Fichas PDF', ficha_html: 'Fichas HTML', color: 'Colores probados', ia: 'Cortes con IA', ia_error: 'Errores de IA', ia_gratis: 'Respaldo gratis (Qwen)' };
let diasPanel = 30;
function barrasLista(pares, total) {
  const max = Math.max(1, ...pares.map(p => p[1]));
  return pares.length ? pares.map(([k, v, extra]) => `<div class="pf"><span>${esc(k)}</span><div class="bar"><i style="width:${Math.max(3, v / max * 100)}%"></i></div><b>${v}${extra ? `<small> ${extra}</small>` : ''}</b></div>`).join('')
    : '<p class="ayuda" style="margin:0">Sin datos en este periodo.</p>';
}
function contar(lista, f) { const m = {}; lista.forEach(x => { const k = f(x); if (k) m[k] = (m[k] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1]); }
async function pintarPanel() {
  const cont = $('#panel'); if (!cont) return;
  cont.innerHTML = `<div class="cab"><h3 style="font-size:19px;margin:0">Panel de Estudio Dueik</h3></div>
    <div class="seg mini" id="seg-panel" style="margin:10px 0">${[7, 30, 90].map(d => `<button type="button" data-dias="${d}" aria-pressed="${diasPanel === d}">${d} días</button>`).join('')}</div>
    <div id="panel-cuerpo"><p class="msg">Cargando…</p></div>`;
  cont.querySelectorAll('[data-dias]').forEach(b => b.addEventListener('click', () => { diasPanel = Number(b.dataset.dias); pintarPanel(); }));
  let d, equipo = [];
  try { [d, equipo] = await Promise.all([Nube.panel(diasPanel), Nube.equipo().catch(() => [])]); }
  catch (e) { $('#panel-cuerpo').innerHTML = `<p class="msg">${esc(e.message)}</p>`; return; }
  const t = d.totales || {}, n = k => t[k] || 0;
  // Visitas por día
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const dias = [...Array(diasPanel)].map((_, i) => { const x = new Date(hoy); x.setDate(x.getDate() - (diasPanel - 1 - i)); return x.toLocaleDateString('sv-SE'); });
  const visDia = Object.fromEntries(dias.map(x => [x, 0]));
  (d.por_dia || []).forEach(r => { if (r.tipo === 'visita' && r.dia in visDia) visDia[r.dia] = r.n; });
  const vals = dias.map(x => visDia[x]), maxV = Math.max(1, ...vals), W = 320, H = 110, bw = W / vals.length;
  const grafico = `<svg viewBox="0 0 ${W} ${H + 16}" class="graf" role="img" aria-label="Visitas por día">
    ${vals.map((v, i) => `<rect x="${(i * bw + bw * 0.15).toFixed(1)}" y="${(H - v / maxV * H).toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${(v / maxV * H).toFixed(1)}" rx="2"><title>${dias[i]}: ${v}</title></rect>`).join('')}
    <text x="0" y="${H + 13}">${dias[0].slice(5).split('-').reverse().join('/')}</text><text x="${W}" y="${H + 13}" text-anchor="end">hoy</text><text x="${W}" y="10" text-anchor="end">máx ${maxV}</text></svg>`;
  // Datos de los análisis guardados (todos los clientes)
  const desde = Date.now() - diasPanel * 864e5;
  const enPeriodo = registros.filter(r => new Date(r.fecha).getTime() >= desde);
  const clientesTot = new Set(registros.map(r => claveCliente(r.cliente))).size;
  const res = r => r.resultado || {};
  const pruebasIA = contar(registros.flatMap(r => Object.keys({ ...(r.rutas || {}), ...(r.fotos || {}) }).filter(k => k.startsWith('prueba-')).map(k => k.slice(7))), x => nombrePrueba(x)).slice(0, 8);
  const kpi = (et, v, sub = '') => `<div class="kpi"><small>${et}</small><strong>${v}</strong>${sub ? `<span>${sub}</span>` : ''}</div>`;
  $('#panel-cuerpo').innerHTML = `
    <div class="kpis" style="margin-top:0">
      ${kpi('Visitas', n('visita'), `${d.unicos || 0} personas distintas`)}
      ${kpi('Cuentas creadas', n('registro'), 'invitados nuevos')}
      ${kpi('Análisis', enPeriodo.length, `${clientesTot} clientes en total`)}
      ${kpi('Cortes con IA', n('ia'), n('ia_error') ? `${n('ia_error')} fallidos` : 'sin errores')}
      ${kpi('Instalaciones', n('instalada') || n('instalar'), 'como app')}
      ${kpi('Compartido', n('compartir_app'), 'veces')}
    </div>
    <h4 class="pt">Visitas por día</h4>${grafico}
    <h4 class="pt">De dónde llegan</h4>${barrasLista((d.origen || []).map(o => [o.origen, o.n, `· ${o.unicos} pers.`]))}
    <h4 class="pt">Dispositivos</h4>${barrasLista((d.dispositivo || []).map(o => [o.dispositivo, o.n]))}
    <h4 class="pt">Clics y acciones</h4>${barrasLista(Object.entries(t).filter(([k]) => k !== 'visita').map(([k, v]) => [NOMBRE_EVENTO[k] || k, v]).sort((a, b) => b[1] - a[1]))}
    <h4 class="pt">Uso de la IA</h4>${barrasLista((d.ia || []).map(x => [(x.tipo === 'ia_error' || /falló/.test(x.detalle) ? '✕ ' : '✓ ') + (x.detalle || '—'), x.n]))}
    <h4 class="pt">Rostros analizados <small>(periodo)</small></h4>${barrasLista(contar(enPeriodo, r => res(r).forma))}
    <h4 class="pt">Cráneos</h4>${barrasLista(contar(enPeriodo, r => res(r).craneo))}
    <h4 class="pt">Temperamentos</h4>${barrasLista(contar(enPeriodo, r => res(r).temp && res(r).temp[0]))}
    <h4 class="pt">Sexo</h4>${barrasLista(contar(enPeriodo, r => ({ hombre: 'Hombre', mujer: 'Mujer', nodecir: 'No dice' })[(r.pelo || {}).sexo || 'hombre']))}
    <h4 class="pt">Cantidad de pelo</h4>${barrasLista(contar(enPeriodo, r => ({ normal: 'Normal', escaso: 'Escaso', calvo: 'Muy poco' })[(r.pelo || {}).densidad || 'normal']))}
    <h4 class="pt">Cortes más guardados</h4>${barrasLista(pruebasIA)}
    <h4 class="pt">Usuarios</h4>${barrasLista(contar(equipo, u => ROL_TXT[u.rol] + (u.activo ? '' : ' (inactivo)')))}
    <p class="ayuda" style="margin:12px 0 0">Las visitas se cuentan una vez por sesión. "Directo" incluye links abiertos desde WhatsApp, que no informa el origen. Para saber qué publicación trae más gente, comparte el link con <b>?ref=</b>, por ejemplo <code>${esc(location.origin)}/?ref=historia</code>.</p>`;
}

// ===================== Inicio =====================
pintarPasos();
BD.abrir().then(async () => { await recargar(); pintarLista(); iniciarNube(); })
  .catch(() => { $('#lista').innerHTML = '<div class="vacio">Este navegador no permite guardar datos (¿modo incógnito?). Puedes analizar, pero no se guardará el historial.</div>'; });
