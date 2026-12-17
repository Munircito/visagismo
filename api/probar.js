// Probador de cortes: edita la foto del cliente con IA, en cascada.
//   1) Cloudflare Workers AI (FLUX.2 klein): GRATIS, 10.000 neuronas al día; al agotarse se corta (no cobra).
//   2) Respaldos de pago, solo si su clave está en Vercel: Grok (XAI_API_KEY), Gemini (GEMINI_API_KEY),
//      OpenAI (OPENAI_API_KEY). Se prueban en el orden de IA_ORDEN (por defecto "cloudflare,grok,gemini,openai").
// Claude y DeepSeek no se incluyen porque no generan ni editan imágenes.
const { responder, miembro, leerJSON, sb } = require('./_comun');

const MODELO = process.env.CF_IMAGE_MODEL || '@cf/black-forest-labs/flux-2-klein-4b';
const MODELO_PRO = process.env.CF_IMAGE_MODEL_PRO || '@cf/black-forest-labs/flux-2-klein-9b';
const MODELO_GROK = process.env.XAI_IMAGE_MODEL || 'grok-imagine-image-2.0';
const MODELO_GEMINI = process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';
const MODELO_OPENAI = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2';
const ESPERA = 25000;   // tope por proveedor (ms); la función completa tiene 60 s

function prompt(corte) {
  return [
    'Professional photo retouch of image 0, a real photo of a hair salon or barbershop client. Change ONLY the hairstyle to:',
    corte + '.',
    'The new hair must look like real hair photographed in this same photo: natural strand-level texture, soft flyaways, natural volume that fits the size of the head, real hairline and parting, soft shadows on the forehead and neck, and the same light direction, white balance, sharpness, grain and focus as the rest of the photo. It must not look like a wig, a helmet, a painting or a cut-out.',
    'The face must stay exactly identical to the original: same eyes, eyebrows, nose, mouth, lips, cheeks, jaw, chin, skin, expression and identity.',
    'Do NOT add a beard, mustache, stubble or any facial hair; never change existing facial hair.',
    "Keep the same ears, neck, clothing, background, framing and camera angle. Keep the client's natural hair color.",
    'Photorealistic, high-end salon photography, no text, no retouching artifacts.',
  ].join(' ');
}

const esCupo = (status, msg) => status === 429 || status === 402 || /neuron|limit|quota|capacity|exhaust|billing|credit|insufficient|balance/i.test(msg || '');
async function pedir(url, opciones) {
  const r = await fetch(url, { ...opciones, signal: AbortSignal.timeout(ESPERA) });
  const j = await r.json().catch(() => ({}));
  return { r, j };
}
async function aBase64(url) {   // por si un proveedor devuelve un enlace en vez de la imagen
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('no se pudo descargar la imagen generada');
  return Buffer.from(await r.arrayBuffer()).toString('base64');
}

// ---- 1) Cloudflare (gratis) ----
async function cloudflare(modelo, texto, imagen, w, h) {
  const cuenta = process.env.CF_ACCOUNT_ID || '67b7d31afa75222853e5eae13c95256c', token = process.env.CF_API_TOKEN;
  if (!token) return { error: 'sin clave de Cloudflare', omitido: true };
  const form = new FormData();
  form.append('prompt', texto);
  form.append('input_image_0', new Blob([Buffer.from(imagen, 'base64')], { type: 'image/jpeg' }), 'cliente.jpg');
  form.append('width', String(w));
  form.append('height', String(h));
  const { r, j } = await pedir(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cuenta)}/ai/run/${modelo}`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: form,
  });
  const img = j.result && (j.result.image || (j.result.images && j.result.images[0]));
  if (r.ok && j.success !== false && img) return { img };
  const msg = (j.errors && j.errors[0] && j.errors[0].message) || (r.ok ? 'sin imagen' : 'HTTP ' + r.status);
  return { error: msg, cupo: esCupo(r.status, msg) };
}

// ---- 2) Grok (xAI) ----
async function grok(texto, imagen) {
  const clave = process.env.XAI_API_KEY;
  if (!clave) return { error: 'sin clave de Grok', omitido: true };
  const { r, j } = await pedir('https://api.x.ai/v1/images/edits', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + clave },
    body: JSON.stringify({ model: MODELO_GROK, prompt: texto, image: { url: 'data:image/jpeg;base64,' + imagen, type: 'image_url' }, response_format: 'b64_json' }),
  });
  const d = j.data && j.data[0];
  if (r.ok && d && d.b64_json) return { img: d.b64_json };
  if (r.ok && d && d.url) return { img: await aBase64(d.url) };
  const msg = (j.error && (j.error.message || j.error)) || j.message || (r.ok ? 'Grok no devolvió imagen' : 'HTTP ' + r.status);
  return { error: String(msg), cupo: esCupo(r.status, String(msg)) };
}

// ---- 3) Gemini (Google; con Google AI Pro se pagan con los créditos mensuales) ----
async function gemini(texto, imagen) {
  const clave = process.env.GEMINI_API_KEY;
  if (!clave) return { error: 'sin clave de Gemini', omitido: true };
  const { r, j } = await pedir(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODELO_GEMINI)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': clave },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: texto }, { inlineData: { mimeType: 'image/jpeg', data: imagen } }] }],
      generationConfig: { responseModalities: ['IMAGE'] },
    }),
  });
  const partes = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
  const p = partes.find(x => (x.inlineData || x.inline_data));
  if (r.ok && p) return { img: (p.inlineData || p.inline_data).data };
  const msg = (j.error && j.error.message) || (r.ok ? 'Gemini no devolvió imagen' : 'HTTP ' + r.status);
  return { error: msg, cupo: esCupo(r.status, msg) };
}

// ---- 4) OpenAI (ChatGPT) ----
async function openai(texto, imagen, w, h) {
  const clave = process.env.OPENAI_API_KEY;
  if (!clave) return { error: 'sin clave de OpenAI', omitido: true };
  const form = new FormData();
  form.append('model', MODELO_OPENAI);
  form.append('prompt', texto);
  form.append('image', new Blob([Buffer.from(imagen, 'base64')], { type: 'image/jpeg' }), 'cliente.jpg');
  form.append('size', h > w ? '1024x1536' : w > h ? '1536x1024' : '1024x1024');
  form.append('quality', process.env.OPENAI_IMAGE_QUALITY || 'medium');
  const { r, j } = await pedir('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { Authorization: 'Bearer ' + clave }, body: form });
  const d = j.data && j.data[0];
  if (r.ok && d && d.b64_json) return { img: d.b64_json };
  if (r.ok && d && d.url) return { img: await aBase64(d.url) };
  const msg = (j.error && j.error.message) || (r.ok ? 'OpenAI no devolvió imagen' : 'HTTP ' + r.status);
  return { error: msg, cupo: esCupo(r.status, msg) };
}

async function registrarIA(tipo, detalle, usuario = null) {   // estadística para el panel; nunca bloquea la respuesta si falla
  try { await sb('/rest/v1/eventos', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ tipo, detalle, usuario }) }); } catch (e) { /* nada */ }
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return responder(res, 405, { error: 'Usa POST' });
  try {
    const yo = await miembro(req, ['super', 'admin', 'barbero']);
    const b = await leerJSON(req);
    const imagen = String(b.imagen || '').replace(/^data:image\/\w+;base64,/, '');
    const corte = String(b.corte || '').trim().slice(0, 600);
    if (!imagen || imagen.length > 2_000_000) return responder(res, 400, { error: 'Foto inválida o muy grande.' });
    if (!corte) return responder(res, 400, { error: 'Falta el corte.' });
    // Tamaño de salida: misma proporción que la foto, múltiplos de 16, lado mayor 1024
    const pw = Math.max(64, Number(b.ancho) || 768), ph = Math.max(64, Number(b.alto) || 1024);
    const k = 1024 / Math.max(pw, ph), w = Math.round(pw * k / 16) * 16, h = Math.round(ph * k / 16) * 16;
    // Calidad rápida a 768 px: gasta cerca de la mitad del cupo gratis (la cara se repone desde la foto original)
    const kr = 768 / Math.max(pw, ph), wr = Math.round(pw * kr / 16) * 16, hr = Math.round(ph * kr / 16) * 16;
    let pro = b.calidad !== 'rapida', aviso0 = null;
    const texto = prompt(corte);
    // Reserva del cupo gratis: después de MAX_ALTA_DIA pruebas en alta calidad, el resto del día va en calidad baja
    // (una en alta gasta lo mismo que ~6 en baja; así nunca se queda la barbería sin pruebas a mitad del día).
    if (pro) {
      try {
        const desde = new Date(); desde.setUTCHours(0, 0, 0, 0);
        const filas = await sb(`/rest/v1/eventos?tipo=eq.ia&detalle=eq.${encodeURIComponent('Cloudflare alta calidad')}&creado=gte.${encodeURIComponent(desde.toISOString())}&select=id`);
        if (filas && filas.length >= Number(process.env.MAX_ALTA_DIA || 8)) { pro = false; aviso0 = 'se usó calidad baja para cuidar el cupo de hoy'; }
      } catch (e) { /* si no se puede contar, sigue igual */ }
    }

    // La cascada: cada paso solo se usa si el anterior falló o se quedó sin cupo
    const pasos = {
      cloudflare: [
        ...(pro ? [['Cloudflare alta calidad', () => cloudflare(MODELO_PRO, texto, imagen, w, h)]] : []),
        ['Cloudflare rápida', () => cloudflare(MODELO, texto, imagen, wr, hr)],
      ],
      grok: [['Grok', () => grok(texto, imagen)]],
      gemini: [['Gemini', () => gemini(texto, imagen)]],
      openai: [['ChatGPT (OpenAI)', () => openai(texto, imagen, w, h)]],
    };
    const orden = (process.env.IA_ORDEN || 'cloudflare,grok,gemini,openai').split(',').map(x => x.trim().toLowerCase()).filter(x => pasos[x]);
    const errores = [];
    let todoCupo = true;
    for (const nombre of orden.flatMap(x => pasos[x])) {
      let r;
      try { r = await nombre[1](); } catch (e) { r = { error: e.name === 'TimeoutError' ? 'tardó demasiado' : e.message }; }
      if (r.img) {
        const primero = nombre[0] === (pro ? 'Cloudflare alta calidad' : 'Cloudflare rápida');
        const aviso = primero ? aviso0 : `se usó ${nombre[0]}${/Cloudflare/.test(nombre[0]) ? '' : ' (respaldo de pago)'}`;
        await registrarIA('ia', nombre[0], yo.id);
        return responder(res, 200, { imagen: r.img, tipo: 'image/jpeg', aviso, proveedor: nombre[0] });
      }
      if (r.omitido) continue;
      errores.push(`${nombre[0]}: ${r.error}`);
      if (!r.cupo) todoCupo = false;
      console.error('IA', nombre[0], r.error);
    }
    await registrarIA('ia_error', (todoCupo ? 'sin cupo · ' : '') + errores.join(' | ').slice(0, 100), yo.id);
    if (!errores.length) return responder(res, 500, { error: 'Falta conectar algún servicio de IA en el servidor.' });
    if (todoCupo) return responder(res, 429, { error: 'Se acabaron las pruebas de hoy en todos los servicios. Las gratis vuelven a las 21:00 (hora de Chile).' });
    return responder(res, 502, { error: 'Ningún servicio de IA pudo generar el corte. ' + errores.join(' · ') });
  } catch (e) {
    return responder(res, e.status || 500, { error: e.message || 'Error' });
  }
};
