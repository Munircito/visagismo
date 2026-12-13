// Visagismo Dueik — cálculo puro: puntos, geometría sobre máscaras, medición y recomendaciones.
// Sin DOM ni MediaPipe: se puede probar con Node.

export const VISTAS = {
  frontal: {
    t: 'Frontal', ob: true, h: 'De frente, mirada a la cámara, sin inclinar la cabeza.',
    pts: [['hair', 'Nacimiento del pelo', .5, .17], ['gl', 'Entrecejo', .5, .35], ['sn', 'Base de la nariz', .5, .52], ['me', 'Mentón', .5, .72],
      ['ftL', 'Frente izq.', .37, .27], ['ftR', 'Frente der.', .63, .27], ['zyL', 'Pómulo izq.', .3, .42], ['zyR', 'Pómulo der.', .7, .42],
      ['goL', 'Mandíbula izq.', .35, .63], ['goR', 'Mandíbula der.', .65, .63], ['euL', 'Cráneo izq.', .24, .34], ['euR', 'Cráneo der.', .76, .34]],
    lin: [['hair', 'me'], ['ftL', 'ftR'], ['zyL', 'zyR'], ['goL', 'goR'], ['euL', 'euR']], hz: ['hair', 'gl', 'sn', 'me'],
  },
  perfil: {
    t: 'Perfil', h: 'De lado exacto (90°), oreja visible, mirando al frente.',
    pts: [['gl', 'Entrecejo', .3, .38], ['op', 'Nuca (más atrás)', .78, .42], ['sn', 'Base de la nariz', .3, .55], ['me', 'Mentón', .34, .75]],
    lin: [['gl', 'op'], ['gl', 'sn'], ['sn', 'me']], hz: [],
  },
  cenital: {
    t: 'Desde arriba', h: 'Cliente sentado; foto desde encima, frente hacia arriba de la imagen.',
    pts: [['fr', 'Frente', .5, .14], ['bk', 'Nuca', .5, .86], ['lL', 'Lado izq.', .24, .5], ['lR', 'Lado der.', .76, .5]],
    lin: [['fr', 'bk'], ['lL', 'lR']], hz: [],
  },
};

export function plantilla(v, w, h) {
  return { w, h, auto: false, p: Object.fromEntries(VISTAS[v].pts.map(([k, , x, y]) => [k, [x, y]])) };
}
export function normalizar(px, w, h) {
  const c = x => Math.min(Math.max(x, 0), 1);
  return { w, h, auto: true, p: Object.fromEntries(Object.entries(px).map(([k, [x, y]]) => [k, [+c(x / w).toFixed(5), +c(y / h).toFixed(5)]])) };
}

// ---------------- Pelo seco ----------------
export const OPC = {
  sexo: [['hombre', 'Hombre'], ['mujer', 'Mujer'], ['nodecir', 'Prefiero no decirlo']],
  deseado: [['corto', 'Corto', 'hasta la oreja'], ['medio', 'Medio', 'mandíbula a hombros'], ['largo', 'Largo', 'bajo los hombros']],
  quien: [['barbero', 'Barbero'], ['yo', 'Yo (Selfie)']],
  largo: [['mojado', 'Mojado o con gorro', '', 0], ['rapado', 'Rapado', '≤1 cm', 0.4], ['corto', 'Corto', '1–3 cm', 1.2], ['medio', 'Medio', '3–7 cm', 2.5], ['largo', 'Largo', '+7 cm', 4]],
  textura: [['liso', 'Liso', 1], ['ondulado', 'Ondulado', 1.35], ['rizado', 'Rizado o afro', 1.9]],
  densidad: [['normal', 'Normal', 'pelo completo'], ['escaso', 'Escaso', 'entradas o coronilla'], ['calvo', 'Muy poco', 'casi calvo']],
};
export function grosorPelo(pe) {
  const l = OPC.largo.find(o => o[0] === pe.largo) || OPC.largo[0];
  const t = OPC.textura.find(o => o[0] === pe.textura) || OPC.textura[0];
  if (pe.densidad === 'calvo') return 0;
  const f = l[0] === 'mojado' || l[0] === 'rapado' ? 1 : t[2];
  return +(l[3] * f * (pe.densidad === 'escaso' ? 0.6 : 1)).toFixed(1);
}
const CM_ENTRECEJO_NARIZ = 6.3, CM_LARGO_CRANEO = 19; // promedios de adulto, solo para pasar cm a píxeles

// ---------------- Cantidad de pelo (desde la máscara) ----------------
// Fracción de pelo frente a piel en la parte alta de la cabeza. Frontal: sobre la frente (punto 10 de la malla)
// y entre las sienes; cenital: toda la cabeza. null si la foto no muestra bien esa zona.
export function coberturaPelo(clases, w, h, { lm = null, cabeza = null } = {}) {
  let pelo = 0, piel = 0;
  const cuenta = c => { if (c === CLASE.PELO) pelo++; else if (c === CLASE.PIEL_CARA || c === CLASE.PIEL_CUERPO) piel++; };
  if (lm) {
    const x0 = Math.max(0, Math.round(Math.min(lm[234][0], lm[454][0]))), x1 = Math.min(w - 1, Math.round(Math.max(lm[234][0], lm[454][0])));
    const yTope = Math.round(lm[10][1]), alto = Math.abs(lm[152][1] - lm[10][1]);
    for (let y = Math.max(0, Math.round(yTope - alto * 0.9)); y < yTope; y++) for (let x = x0; x <= x1; x++) cuenta(clases[y * w + x]);
    if (pelo + piel < (x1 - x0) * alto * 0.06) return null;
  } else if (cabeza) {
    for (let i = 0; i < cabeza.length; i++) if (cabeza[i]) cuenta(clases[i]);
    if (pelo + piel < w * h * 0.03) return null;
  } else return null;
  return +(pelo / (pelo + piel)).toFixed(2);
}
export const densidadDe = cob => cob == null ? null : cob < 0.4 ? 'calvo' : cob < 0.7 ? 'escaso' : 'normal';

// ---------------- Temperamento interpretado (visagismo, líneas del rostro) ----------------
// Combina proporción vertical/horizontal, líneas rectas/curvas de la mandíbula, inclinación (frente vs mandíbula)
// y la dirección de cejas y ojos. Devuelve porcentajes, el temperamento dominante y su interpretación.
const TEMP_TXT = {
  'Colérico': { l: 'líneas rectas y marcadas', i: 'Transmite fuerza, decisión y liderazgo.', r: 'Para reforzarlo: líneas limpias, laterales marcados, perfilados rectos. Para suavizarlo: textura, ondas y bordes difuminados.' },
  'Sanguíneo': { l: 'líneas inclinadas y ascendentes', i: 'Transmite energía, alegría y sociabilidad.', r: 'Para reforzarlo: movimiento, asimetría, flequillos ladeados y textura. Para dar seriedad: líneas más simétricas y ordenadas.' },
  'Melancólico': { l: 'líneas verticales suaves', i: 'Transmite sensibilidad, reflexión y elegancia.', r: 'Para reforzarlo: cortes clásicos, raya al lado y acabados pulidos. Para dar más energía: textura arriba y laterales más cortos.' },
  'Fleumático': { l: 'líneas curvas y horizontales', i: 'Transmite calma, cercanía y confianza.', r: 'Para reforzarlo: formas redondeadas y peinados suaves. Para dar más presencia: altura arriba y laterales cortos con líneas rectas.' },
};
const lim = x => Math.max(-1, Math.min(1, x));
export function temperamento(rel, fp, mp, comp) {
  const vert = lim((rel - 1.3) / 0.25), recto = lim((mp - 0.8) / 0.1), incl = lim((fp - mp - 0.06) / 0.14);
  const sube = comp ? ((comp.cejas && comp.cejas.incl > 6 ? 0.5 : 0) + (comp.ojos && comp.ojos.incl > 4 ? 0.5 : 0)) : 0;
  const baja = comp ? ((comp.cejas && comp.cejas.incl < -3 ? 0.5 : 0) + (comp.ojos && comp.ojos.incl < -2 ? 0.5 : 0)) : 0;
  const p = {
    'Colérico': 0.2 + Math.max(0, recto) * 1.2 + Math.max(0, vert) * 0.4,
    'Sanguíneo': 0.2 + Math.max(0, incl) * 1.1 + sube * 0.8,
    'Melancólico': 0.2 + Math.max(0, vert) * 0.9 + Math.max(0, -recto) * 0.5 + baja * 0.6,
    'Fleumático': 0.2 + Math.max(0, -vert) * 1.1 + Math.max(0, -recto) * 0.5,
  };
  const tot = Object.values(p).reduce((a, b) => a + b, 0);
  const pct = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, Math.round(v / tot * 100)]));
  const orden = Object.keys(pct).sort((a, b) => pct[b] - pct[a]);
  const [a, b] = orden, mixto = pct[b] >= pct[a] * 0.75;
  const nombre = mixto ? `${a}-${b.toLowerCase()}` : a;
  const t = TEMP_TXT[a];
  const texto = `${t.i}${mixto ? ' Con un componente ' + b.toLowerCase() + ': ' + TEMP_TXT[b].i.charAt(0).toLowerCase() + TEMP_TXT[b].i.slice(1) : ''} ${t.r}`;
  return { nombre, lineas: t.l, pct, texto };
}

// ---------------- Clasificación ----------------
const D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function forma(L, W, F, J) {
  const r = L / W, f = F / W, j = J / W;
  if (f >= .9 && j < .75) return 'Corazón';
  if (f < .8 && j < .78) return 'Diamante';
  if (J > F * 1.06) return 'Triangular';
  if (j >= .88) return r >= 1.38 ? 'Rectangular' : 'Cuadrada';
  return r >= 1.5 ? 'Alargada' : r >= 1.25 ? 'Ovalada' : 'Redonda';
}
export function craneo(ci) {
  if (ci == null) return [null, null];
  if (ci < 76) return ['Dolicocéfalo', ci >= 71 ? 'dolicocéfalo' : 'hiperdolicocéfalo'];
  if (ci < 81) return ['Mesocéfalo', 'mesocéfalo'];
  return ['Braquicéfalo', ci < 85.5 ? 'braquicéfalo' : 'hiperbraquicéfalo'];
}
// Ángulo de convexidad facial G-Sn-Pg; el sentido sale de dónde está la nuca.
export function anguloPerfil(gl, sn, me, op) {
  const a = Math.atan2(gl[1] - sn[1], gl[0] - sn[0]), b = Math.atan2(me[1] - sn[1], me[0] - sn[0]);
  let ang = Math.abs(a - b) * 180 / Math.PI;
  if (ang > 180) ang = 360 - ang;
  const dir = op[0] > gl[0] ? 1 : -1;
  const cruz = (me[0] - gl[0]) * (sn[1] - gl[1]) - (me[1] - gl[1]) * (sn[0] - gl[0]);
  if (cruz * dir <= 0) ang = 360 - ang;
  return { ang: +ang.toFixed(1), t: ang < 165 ? 'Convexo' : ang > 180 ? 'Cóncavo' : 'Recto' };
}

const aPx = q => Object.fromEntries(Object.entries(q.p).map(([k, [x, y]]) => [k, [x * q.w, y * q.h]]));

export function medir(puntos, pelo = { largo: 'mojado', textura: 'liso' }, comp = null) {
  const f = aPx(puntos.frontal);
  const L = D(f.hair, f.me), W = D(f.zyL, f.zyR), F = D(f.ftL, f.ftR), J = D(f.goL, f.goR), H = D(f.euL, f.euR);
  const ef = D(f.gl, f.sn) || 1;
  const t1 = Math.abs(f.gl[1] - f.hair[1]), t2 = Math.abs(f.sn[1] - f.gl[1]), t3 = Math.abs(f.me[1] - f.sn[1]), tt = t1 + t2 + t3 || 1;
  const T = [t1 / tt * 100, t2 / tt * 100, t3 / tt * 100].map(x => +x.toFixed(1));
  const sh = forma(L, W, F, J);
  const tp = grosorPelo(pelo);
  const Hc = Math.max(H - 2 * tp * (ef / CM_ENTRECEJO_NARIZ), W * .8);

  let ci = null, fuente = '', perfil = null, occ = null;
  if (puntos.perfil) {
    const s = aPx(puntos.perfil), es = D(s.gl, s.sn) || 1;
    const len = Math.max(D(s.gl, s.op) - tp * (es / CM_ENTRECEJO_NARIZ), es * 2);
    perfil = anguloPerfil(s.gl, s.sn, s.me, s.op);
    occ = +(len / es).toFixed(2);
    if (!puntos.cenital) { ci = (Hc / ef) / (len / es) * 100; fuente = 'frontal + perfil (estimado)'; }
  }
  if (puntos.cenital) {
    const t = aPx(puntos.cenital), Lm = D(t.fr, t.bk) || 1, Wm = D(t.lL, t.lR), cpx = Lm / (CM_LARGO_CRANEO + 2 * tp);
    ci = Math.max(Wm - 2 * tp * cpx, Wm * .75) / Math.max(Lm - 2 * tp * cpx, Lm * .8) * 100;
    fuente = 'foto desde arriba';
  }
  const [cr, sub] = craneo(ci);
  return {
    forma: sh, rel: +(L / W).toFixed(2), fp: +(F / W).toFixed(2), mp: +(J / W).toFixed(2),
    T, ci: ci == null ? null : +ci.toFixed(1), fuente, craneo: cr, subtipo: sub, perfil, occ,
    pelo: { ...pelo, cm: tp, conf: tp === 0 ? 'alta' : tp <= 1.5 ? 'media' : 'baja' },
    temp: (t => [t.nombre, t.lineas, t])(temperamento(L / W, F / W, J / W, comp)), aj: ajustes(T, perfil, occ, comp, pelo.sexo, pelo.densidad),
  };
}

// ---------------- Rasgos desde la malla de 478 puntos ----------------
const I = { nasion: 168, glabela: 9, subnasal: 2, menton: 152, frenteAlta: 10, pomA: 234, pomB: 454, manA: 172, manB: 397, frA: 54, frB: 284 };
const ang = (i, e) => Math.atan2(i[1] - e[1], Math.abs(e[0] - i[0])) * 180 / Math.PI;

export function componentes(lm) {
  const P = i => lm[i];
  const ancho = D(P(234), P(454)), alto = D(P(168), P(152));
  const inter = D(P(133), P(362)), ojo = (D(P(33), P(133)) + D(P(362), P(263))) / 2, ro = inter / ojo;
  const tilt = (ang(P(133), P(33)) + ang(P(362), P(263))) / 2;
  const nariz = D(P(64), P(294)), rn = nariz / inter;
  const boca = D(P(61), P(291)), sup = D(P(0), P(13)), inf = D(P(14), P(17)), gros = (sup + inf) / boca;
  const ceja = (ang(P(107), P(70)) + ang(P(336), P(300))) / 2;
  const arco = (i, p, e) => {
    const a = P(i), b = P(p), c = P(e), l = D(a, c) || 1;
    return Math.abs((c[0] - a[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (c[1] - a[1])) / l / l;
  };
  const ar = (arco(107, 105, 70) + arco(336, 334, 300)) / 2;
  const m0 = P(168), m1 = P(152), n = D(m0, m1) || 1, u = [(m1[0] - m0[0]) / n, (m1[1] - m0[1]) / n];
  const pares = [[33, 263], [133, 362], [61, 291], [234, 454], [172, 397], [70, 300], [64, 294], [105, 334]];
  const asim = pares.reduce((s, [a, b]) => {
    const v = [P(a)[0] - m0[0], P(a)[1] - m0[1]], d = v[0] * u[0] + v[1] * u[1];
    const r = [m0[0] + 2 * d * u[0] - v[0], m0[1] + 2 * d * u[1] - v[1]];
    return s + D(r, P(b)) / ancho * 100;
  }, 0) / pares.length;
  const r2 = x => +x.toFixed(2);
  return {
    ojos: { rel: r2(ro), clase: ro < .9 ? 'juntos' : ro > 1.12 ? 'separados' : 'proporcionados', incl: +tilt.toFixed(1), inclClase: tilt > 4 ? 'ascendente' : tilt < -2 ? 'descendente' : 'neutra' },
    nariz: { rel: r2(rn), clase: rn < .9 ? 'angosta' : rn > 1.15 ? 'ancha' : 'proporcionada', largo: r2(D(P(168), P(2)) / alto) },
    boca: { relNariz: r2(boca / nariz), grosor: r2(gros), labios: gros < .26 ? 'finos' : gros > .42 ? 'gruesos' : 'medios' },
    cejas: { incl: +ceja.toFixed(1), dir: ceja > 6 ? 'ascendentes' : ceja < -3 ? 'descendentes' : 'rectas', forma: ar > .12 ? 'arqueadas' : 'rectas' },
    simetria: { desv: +asim.toFixed(1), clase: asim < 3 ? 'alta' : asim < 6 ? 'media' : 'marcada' },
  };
}

// ---------------- Geometría sobre máscaras (Uint8Array w*h, 1 = cabeza) ----------------
export const CLASE = { FONDO: 0, PELO: 1, PIEL_CUERPO: 2, PIEL_CARA: 3, ROPA: 4, OTROS: 5 };

export function mascara(clases, w, h, incluir) {
  const m = new Uint8Array(w * h);
  for (let i = 0; i < m.length; i++) m[i] = incluir.includes(clases[i]) ? 1 : 0;
  return m;
}
// Deja solo la región conectada que contiene la semilla (o la más cercana a ella)
export function region(m, w, h, sx, sy) {
  sx = Math.round(sx); sy = Math.round(sy);
  let seed = -1;
  if (sx >= 0 && sx < w && sy >= 0 && sy < h && m[sy * w + sx]) seed = sy * w + sx;
  if (seed < 0) {
    let best = Infinity;
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (m[y * w + x]) {
      const d = (x - sx) ** 2 + (y - sy) ** 2; if (d < best) { best = d; seed = y * w + x; }
    }
  }
  const out = new Uint8Array(w * h);
  if (seed < 0) return out;
  const pila = [seed]; out[seed] = 1;
  while (pila.length) {
    const i = pila.pop(), x = i % w, y = (i / w) | 0;
    if (x > 0 && m[i - 1] && !out[i - 1]) { out[i - 1] = 1; pila.push(i - 1); }
    if (x < w - 1 && m[i + 1] && !out[i + 1]) { out[i + 1] = 1; pila.push(i + 1); }
    if (y > 0 && m[i - w] && !out[i - w]) { out[i - w] = 1; pila.push(i - w); }
    if (y < h - 1 && m[i + w] && !out[i + w]) { out[i + w] = 1; pila.push(i + w); }
  }
  return out;
}
export function tramo(m, w, y, cx) {
  cx = Math.round(cx);
  if (cx < 0 || cx >= w || !m[y * w + cx]) return null;
  let a = cx, b = cx;
  while (a > 0 && m[y * w + a - 1]) a--;
  while (b < w - 1 && m[y * w + b + 1]) b++;
  return [a, b];
}
export function anchoMaximo(m, w, h, cx, y0, y1) {
  let mejor = null;
  for (let y = Math.max(0, Math.floor(Math.min(y0, y1))); y <= Math.min(h - 1, Math.floor(Math.max(y0, y1))); y++) {
    const t = tramo(m, w, y, cx);
    if (t && (!mejor || t[1] - t[0] > mejor[1] - mejor[0])) mejor = [t[0], t[1], y];
  }
  return mejor;
}
// Sube desde (x, y) mientras la clase sea `interior`; devuelve [y_borde, clase_encontrada]
export function bordeVertical(clases, w, x, y, interior, paso = 3) {
  x = Math.round(x);
  let fuera = 0;
  for (let yy = Math.floor(y); yy >= 0; yy--) {
    const c = clases[yy * w + x];
    fuera = c !== interior ? fuera + 1 : 0;
    if (fuera === paso) return [yy + paso - 1, clases[(yy + paso - 1) * w + x]];
  }
  return null;
}
export function extremo(m, w, h, y0, y1, hacia) {
  let mejor = null;
  for (let y = Math.max(0, Math.floor(Math.min(y0, y1))); y <= Math.min(h - 1, Math.floor(Math.max(y0, y1))); y++) {
    const fila = y * w;
    if (hacia === 'min') { for (let x = 0; x < w; x++) if (m[fila + x]) { if (!mejor || x < mejor[0]) mejor = [x, y]; break; } }
    else { for (let x = w - 1; x >= 0; x--) if (m[fila + x]) { if (!mejor || x > mejor[0]) mejor = [x, y]; break; } }
  }
  return mejor;
}
export function contornoFrontal(m, w, h, y0, y1, miraIzq) {
  const out = [];
  for (let y = Math.max(0, Math.floor(Math.min(y0, y1))); y <= Math.min(h - 1, Math.floor(Math.max(y0, y1))); y++) {
    const fila = y * w;
    if (miraIzq) { for (let x = 0; x < w; x++) if (m[fila + x]) { out.push([x, y]); break; } }
    else { for (let x = w - 1; x >= 0; x--) if (m[fila + x]) { out.push([x, y]); break; } }
  }
  return out;
}
export function ejes(m, w, h) {
  let n = 0, sx = 0, sy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) { n++; sx += x; sy += y; }
  if (n < 50) return null;
  const cx = sx / n, cy = sy / n;
  let xx = 0, yy = 0, xy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) { const dx = x - cx, dy = y - cy; xx += dx * dx; yy += dy * dy; xy += dx * dy; }
  const th = 0.5 * Math.atan2(2 * xy, xx - yy);
  let u = [Math.cos(th), Math.sin(th)], v = [-u[1], u[0]];
  const proy = (e) => {
    let mn = Infinity, mx = -Infinity;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) { const p = (x - cx) * e[0] + (y - cy) * e[1]; if (p < mn) mn = p; if (p > mx) mx = p; }
    return [mn, mx];
  };
  let [a0, a1] = proy(u), [b0, b1] = proy(v);
  if (a1 - a0 < b1 - b0) { [u, v] = [v, u]; [a0, a1, b0, b1] = [b0, b1, a0, a1]; }
  const pt = (e, t) => [cx + e[0] * t, cy + e[1] * t];
  return { a1: pt(u, a0), a2: pt(u, a1), b1: pt(v, b0), b2: pt(v, b1) };
}

// ---------------- Puntos desde detecciones ----------------
export function frontalDesde(lm, clases, w, h) {
  // lm: 478 [x,y] en píxeles; clases: Uint8Array w*h o null
  const P = i => lm[i], avisos = [];
  const gl = P(I.glabela), sn = P(I.subnasal), me = P(I.menton), fa = P(I.frenteAlta);
  const cx = (P(I.nasion)[0] + me[0]) / 2, lr = (a, b) => a[0] <= b[0] ? [a, b] : [b, a];
  let hair = null, eu = null;
  if (clases) {
    const b = bordeVertical(clases, w, fa[0], fa[1], CLASE.PIEL_CARA);
    if (b && b[1] === CLASE.PELO) hair = [fa[0], b[0]];
    else if (b) avisos.push('No se ve línea de pelo (calvicie o pelo muy corto): nacimiento del pelo estimado.');
  }
  if (!hair) hair = [gl[0], gl[1] - (me[1] - sn[1])];
  if (clases) {
    const cab = region(mascara(clases, w, h, [CLASE.PELO, CLASE.PIEL_CARA]), w, h, cx, gl[1]);
    const fila = anchoMaximo(cab, w, h, cx, hair[1] - (gl[1] - hair[1]) * .6, gl[1]);
    if (fila) eu = [[fila[0], fila[2]], [fila[1], fila[2]]];
  }
  if (!eu) {
    const [zl, zr] = lr(P(I.pomA), P(I.pomB)), m = (zr[0] - zl[0]) / 2 * 1.12, y = gl[1] - (me[1] - sn[1]) * .15;
    eu = [[cx - m, y], [cx + m, y]];
    avisos.push('Ancho del cráneo estimado: revisa los puntos 11 y 12.');
  }
  const [ftL, ftR] = lr(P(I.frA), P(I.frB)), [zyL, zyR] = lr(P(I.pomA), P(I.pomB)), [goL, goR] = lr(P(I.manA), P(I.manB)), [euL, euR] = lr(eu[0], eu[1]);
  return { puntos: normalizar({ hair, gl, sn, me, ftL, ftR, zyL, zyR, goL, goR, euL, euR }, w, h), comp: componentes(lm), avisos };
}

// Hacia dónde mira un perfil según la máscara: la piel de la cara queda adelante y el pelo atrás.
// Devuelve +1 (mira a la izquierda de la foto), -1 (mira a la derecha) o 0 (no se sabe), y datos de la cara.
export function sentidoPerfil(clases, cab, w, h, CL) {
  let sp = 0, np = 0, sc = 0, nc = 0, top = h, bot = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!cab[i]) continue;
    if (clases[i] === CL.PELO) { sp += x; np++; }
    else if (clases[i] === CL.PIEL_CARA) { sc += x; nc++; if (y < top) top = y; if (y > bot) bot = y; }
  }
  if (nc < 200) return { s: 0 };
  const cara = { top, bot };
  if (np < 150) return { s: 0, cara };
  const dx = sp / np - sc / nc, ancho = Math.sqrt(nc);
  return { s: Math.abs(dx) < ancho * 0.08 ? 0 : dx > 0 ? 1 : -1, cara };
}
// Plantilla del perfil mirando hacia el lado indicado
export function plantillaPerfil(w, h, miraIzq) {
  const t = plantilla('perfil', w, h);
  if (!miraIzq) for (const k in t.p) t.p[k] = [1 - t.p[k][0], t.p[k][1]];
  return t;
}
export function perfilDesde(cab, w, h, ojoY, bocaY, nariz, oreja) {
  const miraIzq = nariz[0] < oreja[0], d = bocaY - ojoY;
  if (d <= 4) return null;
  const fr = miraIzq ? 'min' : 'max', at = miraIzq ? 'max' : 'min';
  const gl = extremo(cab, w, h, ojoY - .6 * d, ojoY, fr);
  const punta = extremo(cab, w, h, ojoY, bocaY, fr);
  const me = extremo(cab, w, h, bocaY, bocaY + 1.3 * d, fr);
  const op = extremo(cab, w, h, ojoY - 1.6 * d, bocaY, at);
  if (!gl || !punta || !me || !op) return null;
  const c = contornoFrontal(cab, w, h, punta[1], bocaY - .1 * d, miraIzq);
  const sn = c.length ? c.reduce((a, p) => (miraIzq ? p[0] > a[0] : p[0] < a[0]) ? p : a) : [punta[0], punta[1] + .3 * d];
  return normalizar({ gl, op, sn, me }, w, h);
}

export function cenitalDesde(cab, w, h) {
  const e = ejes(cab, w, h);
  if (!e) return null;
  const [fr, bk] = e.a1[1] <= e.a2[1] ? [e.a1, e.a2] : [e.a2, e.a1];
  const [lL, lR] = e.b1[0] <= e.b2[0] ? [e.b1, e.b2] : [e.b2, e.b1];
  return normalizar({ fr, bk, lL, lR }, w, h);
}

// ---------------- Recomendaciones ----------------
export const FACE = {
  'Ovalada': { d: 'Proporcionada: pómulos lo más ancho; frente y mandíbula algo más angostas.', c: ['Casi todo funciona: pompadour, quiff, crop texturizado, undercut, raya al lado', 'Se puede jugar con el largo arriba sin compensar'], b: ['Cualquier estilo; líneas de mejilla y cuello limpias'], x: ['Flequillos pesados que tapen la frente'] },
  'Redonda': { d: 'Largo y ancho parecidos, mandíbula suave.', c: ['Volumen arriba y laterales cortos (fade medio o alto) para alargar', 'Quiff, pompadour, faux hawk o raya marcada'], b: ['Más largo en el mentón y mejillas perfiladas: candado, barba en punta'], x: ['Volumen a los lados', 'Cortes tipo casco', 'Flequillo recto'] },
  'Cuadrada': { d: 'Frente, pómulos y mandíbula de ancho parecido; ángulos marcados.', c: ['Crop francés texturizado, buzz cut, side part clásico, taper', 'Algo de largo arriba con textura suaviza los ángulos'], b: ['Corta y pareja, o redondeada en el mentón para suavizar'], x: ['Laterales voluminosos'] },
  'Rectangular': { d: 'Larga, con frente, pómulos y mandíbula de ancho similar.', c: ['No sumar altura: crop, flequillo o textura hacia adelante', 'Laterales con taper bajo o tijera'], b: ['Completa, con volumen en los lados'], x: ['Pompadour alto', 'Fade alto', 'Barba larga en el mentón'] },
  'Alargada': { d: 'Bastante más larga que ancha, mandíbula suave.', c: ['Flequillo, crop o largo medio hacia adelante', 'Laterales con algo de largo (taper bajo)'], b: ['Completa y llena en los lados; mentón corto'], x: ['Altura extra arriba', 'Perilla larga'] },
  'Corazón': { d: 'Frente ancha y mentón angosto.', c: ['Largo medio con textura, flequillo ladeado', 'Laterales no tan cortos'], b: ['Volumen en mentón y mandíbula para equilibrar la frente'], x: ['Mucho volumen arriba con laterales al cero'] },
  'Diamante': { d: 'Pómulos marcados y anchos; frente y mentón angostos.', c: ['Volumen o flequillo en la frente y algo de ancho en las sienes', 'Textura suelta, largo medio'], b: ['Volumen en el mentón'], x: ['Laterales al cero', 'Puntas hacia arriba'] },
  'Triangular': { d: 'Mandíbula más ancha que la frente.', c: ['Volumen arriba y en las sienes: quiff, textura', 'Laterales con algo de largo sobre la oreja'], b: ['Corta y perfilada en la mandíbula'], x: ['Rapado alto con volumen abajo'] },
};
export const SKULL = {
  'Dolicocéfalo': { d: 'Cráneo largo y angosto, nuca prominente.', c: ['Volumen lateral (taper bajo o tijera) para dar ancho', 'Poca altura arriba; textura hacia adelante acorta visualmente', 'La nuca puede ir más corta'], x: ['Laterales al cero con mucho alto arriba'] },
  'Mesocéfalo': { d: 'Cráneo de proporción media.', c: ['Admite casi cualquier corte: manda la forma del rostro'], x: [] },
  'Braquicéfalo': { d: 'Cráneo ancho y corto, nuca más plana.', c: ['Volumen en la parte superior y la coronilla', 'Laterales cortos (fade o taper) para estrechar', 'Algo de largo en coronilla y nuca para disimular el occipital plano'], x: ['Nuca rapada al cero con línea alta', 'Volumen a los lados'] },
};
export const TEMP = {
  'Cuadrada': ['Colérico', 'líneas rectas y verticales: fuerza y liderazgo'], 'Rectangular': ['Colérico', 'líneas rectas y verticales: fuerza y liderazgo'],
  'Alargada': ['Melancólico', 'líneas curvas verticales: sensibilidad'], 'Ovalada': ['Melancólico-sanguíneo', 'líneas curvas equilibradas: armonía'],
  'Redonda': ['Fleumático', 'líneas curvas horizontales: calma y cercanía'], 'Corazón': ['Sanguíneo', 'líneas inclinadas: dinamismo'],
  'Diamante': ['Sanguíneo', 'líneas angulares: energía'], 'Triangular': ['Sanguíneo-colérico', 'base ancha: firmeza'],
};
function ajustes(T, perfil, occ, c, sexo, densidad) {
  const a = [], m = sexo === 'mujer' || sexo === 'nodecir';   // sin sexo: consejos sin barba
  if (densidad === 'calvo') a.push(m ? 'Poco pelo: cortes cortos con textura (pixie, bixie) dan más cuerpo; evitar largos lisos que dejan ver el cuero cabelludo.' : 'Muy poco pelo: lo que mejor se ve es asumirlo. Rapado a navaja o buzz cut con degradado se ven limpios y modernos. Evitar dejar largo arriba para tapar: resalta la calvicie. Una barba bien perfilada equilibra el rostro.');
  else if (densidad === 'escaso') a.push(m ? 'Pelo escaso: capas cortas y textura dan volumen; evitar el largo recto y pesado.' : 'Pelo escaso o con entradas: cortes cortos con textura (crop con degradado, buzz) disimulan las entradas. Evitar peinados largos hacia atrás o tapar con mechones.');
  if (T[0] > 36) a.push('Frente amplia: flequillo o textura hacia adelante; evitar peinar todo hacia atrás.');
  if (T[0] < 29) a.push('Frente corta: peinados hacia arriba o atrás despejan y equilibran.');
  if (T[2] > 37) a.push(m ? 'Tercio inferior largo: volumen a la altura del mentón (bob, ondas) lo equilibra.' : 'Tercio inferior largo: barba corta en el mentón y más llena a los lados.');
  if (T[2] < 30) a.push(m ? 'Tercio inferior corto: largos por debajo del mentón alargan la parte baja.' : 'Tercio inferior corto: dejar largo en el mentón (candado, barba en punta).');
  if (perfil && perfil.t === 'Convexo') a.push(m ? 'Perfil convexo (mentón atrás): volumen en la nuca y largo bajo el mentón equilibran el perfil.' : 'Perfil convexo (mentón atrás): más largo de barba en el mentón para proyectarlo.');
  if (perfil && perfil.t === 'Cóncavo') a.push(m ? 'Perfil cóncavo (mentón adelantado): volumen a los lados y flequillo suave.' : 'Perfil cóncavo (mentón adelantado): mentón corto y volumen lateral.');
  if (occ != null && occ < 2.6) a.push(m ? 'Nuca poco proyectada: volumen en coronilla y nuca; evitar la nuca muy corta.' : 'Nuca poco proyectada: más largo en coronilla y nuca; evitar rapar alto atrás.');
  if (c) {
    if (c.ojos.clase === 'separados') a.push(m ? 'Ojos separados: cejas perfiladas hacia el centro; un flequillo cortina ayuda a centrar la mirada.' : 'Ojos separados: cejas perfiladas hacia el centro y bigote bien definido al medio.');
    if (c.ojos.clase === 'juntos') a.push('Ojos juntos: despejar el entrecejo y dar algo de ancho en las sienes.');
    if (c.nariz.clase === 'ancha') a.push(m ? 'Nariz ancha: capas que enmarquen el rostro y raya al lado la disimulan.' : 'Nariz ancha: un bigote algo más ancho que la nariz la equilibra.');
    if (c.simetria.clase === 'marcada') a.push(m ? 'Asimetría marcada: raya al lado del lado más alto y capas ajustadas a cada lado.' : 'Asimetría marcada: raya al lado del lado más alto y degradados ajustados a cada lado.');
  }
  return a;
}

// ---------------- Recomendaciones para mujer ----------------
export const FACE_MUJER = {
  'Ovalada': { c: ['Casi todo le queda: pixie, bob, long bob, capas largas', 'Puede usar raya al medio o flequillo cortina sin compensar'], b: ['Raya al medio o al lado; los recogidos altos le favorecen'], x: ['Flequillos muy pesados que tapen la frente'] },
  'Redonda': { c: ['Largos por debajo del mentón con capas que enmarquen el rostro', 'Volumen arriba y flequillo ladeado o cortina para alargar', 'Pixie asimétrico con largo arriba'], b: ['Raya al lado; mechones delanteros hacia abajo'], x: ['Bob redondo a la altura de la mandíbula', 'Flequillo recto y pesado', 'Volumen a los lados de las mejillas'] },
  'Cuadrada': { c: ['Capas suaves y ondas que redondeen los ángulos', 'Long bob bajo la mandíbula, shag o wolf cut', 'Flequillo cortina o ladeado'], b: ['Raya al lado y ondas sueltas'], x: ['Bob recto terminado justo en la mandíbula', 'Largo recto sin capas con raya al medio marcada'] },
  'Rectangular': { c: ['Dar ancho: bob a la mandíbula, ondas y volumen a los lados', 'Flequillo recto o cortina para acortar el rostro'], b: ['Ondas o rizos a la altura de las mejillas'], x: ['Largo muy liso sin capas', 'Volumen alto en la coronilla'] },
  'Alargada': { c: ['Dar ancho: bob o bixie con cuerpo, ondas a los lados', 'Flequillo recto o cortina para acortar el rostro'], b: ['Volumen a la altura de las mejillas'], x: ['Largo muy liso sin capas', 'Peinados altos'] },
  'Corazón': { c: ['Volumen de la mandíbula hacia abajo: bob o long bob, ondas en las puntas', 'Flequillo cortina o ladeado para reducir la frente'], b: ['Raya al lado; puntas hacia afuera'], x: ['Pixie muy corto con volumen arriba', 'Mucho volumen en la coronilla'] },
  'Diamante': { c: ['Flequillo (recto o cortina) para ensanchar la frente', 'Volumen a la altura del mentón: long bob, shag, ondas'], b: ['Mechones que caigan sobre los pómulos'], x: ['Peinado todo hacia atrás', 'Largo liso pegado a la cara con raya al medio'] },
  'Triangular': { c: ['Volumen arriba y en las sienes: capas, butterfly, shag', 'Largos por debajo de la mandíbula'], b: ['Volumen en la coronilla; raya al lado'], x: ['Bob terminado en la mandíbula', 'Largo recto sin capas'] },
};
export const SKULL_MUJER = {
  'Dolicocéfalo': { c: ['Volumen a los lados: ondas, bob con cuerpo', 'Evitar alisar el pelo pegado a la cabeza'], x: ['Mucho volumen alto en la coronilla'] },
  'Mesocéfalo': { c: ['Admite casi cualquier corte: manda la forma del rostro'], x: [] },
  'Braquicéfalo': { c: ['Volumen en la coronilla y la parte superior (capas, butterfly)', 'Lados más pegados a la cabeza', 'Algo de volumen en la nuca para disimular el occipital plano'], x: ['Volumen a los lados', 'Nuca muy corta'] },
};
// Recomendaciones según sexo: { d, c, b, bt (título de b), x }
export function recRostro(forma, sexo) {
  const h = FACE[forma]; if (!h) return null;
  if (sexo === 'nodecir') {
    const fm = FACE_MUJER[forma];
    return { d: h.d, c: [...h.c.slice(0, 2), ...fm.c.slice(0, 2)], b: fm.b, bt: 'Peinado', x: [...h.x.slice(0, 2), ...fm.x.slice(0, 1)] };
  }
  if (sexo !== 'mujer') return { ...h, bt: 'Barba' };
  return { d: h.d, ...FACE_MUJER[forma], bt: 'Peinado' };
}
export function recCraneo(craneo, sexo) {
  const h = craneo && SKULL[craneo]; if (!h) return null;
  return sexo === 'mujer' ? { d: h.d, ...SKULL_MUJER[craneo] } : h;
}

export function fichaTexto(nombre, r, notas = '') {
  const sexo = r.pelo && r.pelo.sexo, fc = recRostro(r.forma, sexo), ks = recCraneo(r.craneo, sexo);
  return [
    `Ficha de visagismo — ${nombre}`,
    `Rostro: ${r.forma} (largo/ancho ${r.rel})`,
    `Cráneo: ${r.craneo ? r.craneo + ' · IC ' + r.ci : 'sin datos'}${r.pelo && r.pelo.cm > 0 ? ' (pelo seco, precisión ' + r.pelo.conf + ')' : ''}`,
    `Perfil: ${r.perfil ? r.perfil.t : 'sin datos'}`,
    `Tercios: ${r.T.map(x => x.toFixed(0) + '%').join(' / ')}`,
    `Temperamento: ${r.temp[0]}`,
    `Corte: ${fc.c.concat(ks ? ks.c : []).join('; ')}`,
    `${fc.bt}: ${fc.b.join('; ')}`,
    `Evitar: ${fc.x.concat(ks ? ks.x : []).join('; ')}`,
    r.aj.length ? 'Ajustes: ' + r.aj.join(' ') : '',
    notas ? 'Notas: ' + notas : '',
  ].filter(Boolean).join('\n');
}

// ---------------- Catálogo para el probador de cortes ----------------
// p: descripción para la IA (en inglés, que es como mejor la sigue el modelo de imágenes)
export const CORTES = {
  pompadour: { n: 'Pompadour', p: 'a classic modern pompadour: short faded sides, long voluminous top swept up and back' },
  quiff: { n: 'Quiff', p: 'a textured quiff: short tapered sides, medium-length top brushed up and slightly back with volume at the front' },
  crop: { n: 'Crop francés texturizado', p: 'a textured French crop: short skin fade on the sides, short choppy textured top with a short blunt fringe' },
  buzz: { n: 'Buzz cut', p: 'a uniform buzz cut, very short all over (about 6 mm)' },
  raya: { n: 'Side part clásico', p: 'a classic side part: short tapered sides, neat medium top combed to the side with a defined part line' },
  undercut: { n: 'Undercut', p: 'a disconnected undercut: sides shaved very short, long top slicked back' },
  fadeAlto: { n: 'Fade alto con volumen', p: 'a high skin fade with lots of height and volume on top styled upwards' },
  taper: { n: 'Taper bajo con tijera', p: 'a low taper fade with scissor-cut sides that keep some length, medium natural top' },
  flequillo: { n: 'Flequillo hacia adelante', p: 'a forward-styled fringe haircut: medium length top brushed forward onto the forehead, low taper sides' },
  ladeado: { n: 'Flequillo ladeado', p: 'a side-swept fringe with medium length top and textured ends, soft tapered sides' },
  medio: { n: 'Largo medio texturizado', p: 'a medium-length textured messy haircut, hair around 8-10 cm on top and sides covering the ears slightly' },
  fauxhawk: { n: 'Faux hawk', p: 'a faux hawk: short faded sides, top hair pushed towards the center into a pointed ridge' },
  casco: { n: 'Corte tipo casco', p: 'a rounded bowl cut with even length all around and a straight heavy fringe' },
  lados: { n: 'Volumen a los lados', p: 'a haircut with lots of volume and length on the sides, puffy wide sides and flat top' },
  rapadoAlto: { n: 'Rapado alto + volumen abajo', p: 'sides shaved high to the skin with longer heavier hair low at the back and nape, flat top' },
  slick: { n: 'Peinado hacia atrás', p: 'medium length hair slicked straight back with a wet look, tapered sides' },
  navaja: { n: 'Rapado a navaja', p: 'a completely shaved head with a smooth, clean, naturally shiny bald scalp, no hair on top or sides' },
  buzzFade: { n: 'Buzz cut con degradado', p: 'a very short buzz cut (grade 1 on top) with a skin fade on the sides and a sharp clean lineup' },
  cropFade: { n: 'Crop corto con degradado', p: 'a very short textured crop with a short forward fringe and a high skin fade on the sides' },
  // Mujer (g) con largo (l)
  m_pixie: { g: 'mujer', l: 'corto', n: 'Pixie clásico', p: "a woman's classic pixie cut: very short back and sides, slightly longer soft textured top" },
  m_pixieLargo: { g: 'mujer', l: 'corto', n: 'Pixie con flequillo largo', p: "a woman's long pixie cut with short back and sides and a long side-swept fringe" },
  m_bixie: { g: 'mujer', l: 'corto', n: 'Bixie (bob muy corto)', p: "a woman's bixie cut, between a pixie and a bob, ear length with soft textured layers" },
  m_garcon: { g: 'mujer', l: 'corto', n: 'Garçon texturizado', p: "a woman's short garçon haircut, cropped and textured, swept back on top" },
  m_bob: { g: 'mujer', l: 'medio', n: 'Bob a la mandíbula', p: "a woman's classic chin-length bob with blunt ends" },
  m_bobFleco: { g: 'mujer', l: 'medio', n: 'Bob con flequillo recto', p: "a woman's chin-length bob with a straight full fringe (bangs)" },
  m_lob: { g: 'mujer', l: 'medio', n: 'Long bob (lob)', p: "a woman's long bob (lob), collarbone length, with soft movement" },
  m_shag: { g: 'mujer', l: 'medio', n: 'Shag con capas', p: "a woman's modern shag haircut, shoulder length, choppy layers and curtain bangs" },
  m_wolf: { g: 'mujer', l: 'medio', n: 'Wolf cut', p: "a woman's wolf cut: shaggy layered top with volume and wispy longer ends at shoulder length" },
  m_capas: { g: 'mujer', l: 'largo', n: 'Capas largas', p: "a woman's long layered hair past the shoulders with face-framing layers" },
  m_butterfly: { g: 'mujer', l: 'largo', n: 'Butterfly cut', p: "a woman's long butterfly haircut with voluminous face-framing layers and a bouncy blowout" },
  m_cortina: { g: 'mujer', l: 'largo', n: 'Largo con flequillo cortina', p: "a woman's long hair with curtain bangs parted in the middle" },
  m_recto: { g: 'mujer', l: 'largo', n: 'Largo recto sin capas', p: "a woman's very long straight hair with blunt ends, no layers, sleek middle part" },
  m_ondas: { g: 'mujer', l: 'largo', n: 'Ondas largas con capas', p: "a woman's long layered hair with soft beach waves" },
  m_largoFleco: { g: 'mujer', l: 'largo', n: 'Largo con flequillo recto', p: "a woman's long straight hair with a full straight fringe (bangs)" },
};

const POR_FORMA = {
  'Ovalada': { si: ['pompadour', 'quiff', 'crop', 'undercut', 'raya'], no: ['casco'] },
  'Redonda': { si: ['quiff', 'pompadour', 'fauxhawk', 'fadeAlto', 'raya'], no: ['casco', 'lados', 'flequillo'] },
  'Cuadrada': { si: ['crop', 'buzz', 'raya', 'taper', 'medio'], no: ['lados'] },
  'Rectangular': { si: ['crop', 'flequillo', 'taper'], no: ['pompadour', 'fadeAlto', 'fauxhawk'] },
  'Alargada': { si: ['flequillo', 'crop', 'medio'], no: ['pompadour', 'fadeAlto', 'fauxhawk'] },
  'Corazón': { si: ['medio', 'ladeado', 'taper'], no: ['fadeAlto', 'rapadoAlto'] },
  'Diamante': { si: ['flequillo', 'medio', 'ladeado'], no: ['fauxhawk', 'fadeAlto'] },
  'Triangular': { si: ['quiff', 'medio', 'pompadour'], no: ['rapadoAlto', 'buzz'] },
};
const POR_CRANEO = {
  'Braquicéfalo': { si: ['fadeAlto', 'quiff'], no: ['lados', 'rapadoAlto'] },
  'Dolicocéfalo': { si: ['taper', 'medio'], no: ['fadeAlto', 'pompadour'] },
};

const m = a => a.map(x => 'm_' + x);
const POR_FORMA_MUJER = {
  'Ovalada': { si: m(['pixie', 'garcon', 'bob', 'lob', 'shag', 'capas', 'cortina', 'butterfly']), no: m(['largoFleco']) },
  'Redonda': { si: m(['pixieLargo', 'lob', 'shag', 'capas', 'butterfly', 'cortina']), no: m(['bixie', 'bob', 'bobFleco', 'largoFleco']) },
  'Cuadrada': { si: m(['pixieLargo', 'shag', 'lob', 'wolf', 'ondas', 'capas', 'cortina']), no: m(['bixie', 'bob', 'bobFleco', 'recto']) },
  'Rectangular': { si: m(['bixie', 'pixieLargo', 'bob', 'bobFleco', 'shag', 'largoFleco', 'ondas', 'cortina']), no: m(['recto', 'garcon']) },
  'Alargada': { si: m(['bixie', 'pixieLargo', 'bob', 'bobFleco', 'wolf', 'largoFleco', 'ondas', 'cortina']), no: m(['recto', 'garcon']) },
  'Corazón': { si: m(['pixieLargo', 'bob', 'lob', 'cortina', 'ondas']), no: m(['pixie', 'garcon']) },
  'Diamante': { si: m(['pixieLargo', 'bobFleco', 'lob', 'shag', 'cortina', 'largoFleco', 'ondas']), no: m(['recto', 'garcon']) },
  'Triangular': { si: m(['pixie', 'pixieLargo', 'shag', 'wolf', 'lob', 'butterfly', 'capas']), no: m(['bob', 'bobFleco', 'recto']) },
};
const POR_CRANEO_MUJER = {
  'Braquicéfalo': { si: m(['butterfly', 'shag']), no: [] },
  'Dolicocéfalo': { si: m(['ondas', 'bob']), no: [] },
};

// Devuelve { si: [ids], no: [ids], otros: [ids] } sin repetidos; lo "no" manda sobre lo "sí".
// Mujer: se filtra por el largo que quiere (si no hay "no" de ese largo, se muestran los de todos los largos).
export function sugerenciasCorte(r, { sexo = 'hombre', largo = null } = {}) {
  if (sexo === 'nodecir') {   // sin sexo: lo mejor de ambos catálogos
    const h = sugerenciasCorte(r, { sexo: 'hombre' }), m = sugerenciasCorte(r, { sexo: 'mujer' });
    return { si: [...h.si.slice(0, 4), ...m.si.slice(0, 4)], no: [...h.no.slice(0, 3), ...m.no.slice(0, 3)], otros: [...h.otros, ...m.otros] };
  }
  const mujer = sexo === 'mujer', vacio = { si: [], no: [] };
  const f = (mujer ? POR_FORMA_MUJER : POR_FORMA)[r.forma] || vacio, c = (mujer ? POR_CRANEO_MUJER : POR_CRANEO)[r.craneo] || vacio;
  const delSexo = x => (CORTES[x].g || 'hombre') === (mujer ? 'mujer' : 'hombre');
  const delLargo = x => !mujer || !largo || CORTES[x].l === largo;
  const noTodos = [...new Set([...f.no, ...c.no])];
  const si = [...new Set([...f.si, ...c.si])].filter(x => !noTodos.includes(x) && delLargo(x));
  const noLargo = noTodos.filter(delLargo);
  let no = noLargo.length ? noLargo : noTodos, siF = si;
  // Poco pelo: manda la cantidad de pelo por sobre la forma del rostro
  const dens = r.pelo && r.pelo.densidad;
  if (dens === 'calvo' || dens === 'escaso') {
    if (!mujer) {
      siF = dens === 'calvo' ? ['navaja', 'buzzFade', 'buzz', 'cropFade'] : ['cropFade', 'buzzFade', 'buzz', 'crop', 'navaja'];
      no = ['pompadour', 'quiff', 'slick', 'medio', 'flequillo', 'ladeado', 'raya', 'casco', 'fauxhawk'].filter(x => CORTES[x]);
    } else {
      const finos = ['m_pixie', 'm_bixie', 'm_garcon', 'm_bob', 'm_lob', 'm_shag'].filter(delLargo);
      siF = [...new Set([...finos, ...si])].filter(x => x !== 'm_recto');
      no = [...new Set(['m_recto', 'm_largoFleco', ...no])].filter(x => !siF.includes(x));
    }
  }
  const otros = Object.keys(CORTES).filter(x => delSexo(x) && delLargo(x) && !siF.includes(x) && !no.includes(x));
  return { si: siF, no, otros };
}
