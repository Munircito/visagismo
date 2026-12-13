// Probador de cortes: edita la foto del cliente con FLUX.2 [klein] en Cloudflare Workers AI.
// Gratis: el plan Free de Cloudflare da 10.000 neuronas al día y al agotarse se corta (no cobra).
// Las claves viven solo en el servidor: CF_ACCOUNT_ID y CF_API_TOKEN (variables de Vercel).
const { responder, miembro, leerJSON, sb } = require('./_comun');

const MODELO = process.env.CF_IMAGE_MODEL || '@cf/black-forest-labs/flux-2-klein-4b';
const MODELO_PRO = process.env.CF_IMAGE_MODEL_PRO || '@cf/black-forest-labs/flux-2-klein-9b';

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

// Respaldo de pago (opcional): Gemini con los créditos de Google AI Pro. Solo se usa si existe GEMINI_API_KEY.
const MODELO_GEMINI = process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';
async function generarGemini(texto, imagen) {
  const clave = process.env.GEMINI_API_KEY;
  if (!clave) return { error: 'sin clave de Gemini' };
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODELO_GEMINI)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': clave },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: texto }, { inlineData: { mimeType: 'image/jpeg', data: imagen } }] }],
      generationConfig: { responseModalities: ['IMAGE'] },
    }),
  });
  const j = await r.json().catch(() => ({}));
  const partes = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
  const p = partes.find(x => (x.inlineData || x.inline_data));
  if (r.ok && p) return { img: (p.inlineData || p.inline_data).data };
  const msg = (j.error && j.error.message) || (r.ok ? 'Gemini no devolvió imagen' : 'HTTP ' + r.status);
  return { error: msg, cupo: r.status === 429 || /quota|exhaust|billing|limit/i.test(msg) };
}

async function registrarIA(tipo, detalle) {   // estadística para el panel; nunca bloquea la respuesta si falla
  try { await sb('/rest/v1/eventos', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ tipo, detalle, usuario: null }) }); } catch (e) { /* nada */ }
}

async function generar(cuenta, token, modelo, texto, imagen, w, h) {
  const form = new FormData();
  form.append('prompt', texto);
  form.append('input_image_0', new Blob([Buffer.from(imagen, 'base64')], { type: 'image/jpeg' }), 'cliente.jpg');
  form.append('width', String(w));
  form.append('height', String(h));
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cuenta)}/ai/run/${modelo}`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: form,
  });
  const j = await r.json().catch(() => ({}));
  const img = j.result && (j.result.image || (j.result.images && j.result.images[0]));
  if (r.ok && j.success !== false && img) return { img };
  const msg = (j.errors && j.errors[0] && j.errors[0].message) || (r.ok ? 'sin imagen' : 'HTTP ' + r.status);
  return { error: msg, cupo: r.status === 429 || /neuron|limit|quota|capacity/i.test(msg) };
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return responder(res, 405, { error: 'Usa POST' });
  try {
    await miembro(req, ['super', 'admin', 'barbero']);
    // El Account ID de Cloudflare no es secreto (aparece en las URLs del panel); el token sí, y vive solo en Vercel
    const cuenta = process.env.CF_ACCOUNT_ID || '67b7d31afa75222853e5eae13c95256c', token = process.env.CF_API_TOKEN;
    if (!cuenta || !token) return responder(res, 500, { error: 'Falta conectar el servicio gratuito de IA (Cloudflare) en el servidor.' });
    const b = await leerJSON(req);
    const imagen = String(b.imagen || '').replace(/^data:image\/\w+;base64,/, '');
    const corte = String(b.corte || '').trim().slice(0, 600);
    if (!imagen || imagen.length > 2_000_000) return responder(res, 400, { error: 'Foto inválida o muy grande.' });
    if (!corte) return responder(res, 400, { error: 'Falta el corte.' });
    // Tamaño de salida: misma proporción que la foto, múltiplos de 16, lado mayor 1024
    const pw = Math.max(64, Number(b.ancho) || 768), ph = Math.max(64, Number(b.alto) || 1024);
    const k = 1024 / Math.max(pw, ph), w = Math.round(pw * k / 16) * 16, h = Math.round(ph * k / 16) * 16;

    const pro = b.calidad !== 'rapida', texto = prompt(corte);
    let r = await generar(cuenta, token, pro ? MODELO_PRO : MODELO, texto, imagen, w, h), aviso = null;
    if (!r.img && pro) {   // si el modelo profesional no está disponible o se acabó su cupo, se usa el rápido
      const r2 = await generar(cuenta, token, MODELO, texto, imagen, w, h);
      if (r2.img) { r = r2; aviso = 'se usó la calidad rápida (la profesional no estaba disponible)'; }
      else r = r2;
    }
    if (!r.img && process.env.GEMINI_API_KEY) {   // 3) respaldo: Gemini
      const r3 = await generarGemini(texto, imagen);
      if (r3.img) { r = r3; aviso = 'se acabó el cupo gratis de hoy; se usó Gemini (créditos de Google)'; }
      else { console.error('Gemini:', r3.error); r = { ...r, error: r.error + ' · Gemini: ' + r3.error, cupo: r.cupo && r3.cupo }; }
    }
    if (!r.img) {
      await registrarIA('ia_error', r.cupo ? 'sin cupo' : String(r.error || '').slice(0, 100));
      if (r.cupo) return responder(res, 429, { error: 'Se acabaron las pruebas gratis de hoy. Vuelven a las 21:00 (hora de Chile).' });
      return responder(res, 502, { error: 'El servicio de IA respondió: ' + r.error });
    }
    const img = r.img;
    await registrarIA('ia', aviso && /Gemini/.test(aviso) ? 'gemini' : aviso ? 'rápida (respaldo)' : pro ? 'alta calidad' : 'rápida');
    return responder(res, 200, { imagen: img, tipo: 'image/jpeg', aviso });
  } catch (e) {
    return responder(res, e.status || 500, { error: e.message || 'Error' });
  }
};
