// Probador de cortes: edita la foto del cliente con FLUX.2 [klein] en Cloudflare Workers AI.
// Gratis: el plan Free de Cloudflare da 10.000 neuronas al día y al agotarse se corta (no cobra).
// Las claves viven solo en el servidor: CF_ACCOUNT_ID y CF_API_TOKEN (variables de Vercel).
const { responder, miembro, leerJSON } = require('./_comun');

const MODELO = process.env.CF_IMAGE_MODEL || '@cf/black-forest-labs/flux-2-klein-4b';

function prompt(corte) {
  return [
    'Edit image 0, a photo of a real barbershop client. Change ONLY the hair on top and sides of the head to this haircut:',
    corte + '.',
    'The face must stay exactly identical to the original: same eyes, eyebrows, nose, mouth, lips, cheeks, jaw, chin, skin, expression and identity.',
    'Do NOT add a beard, mustache, stubble or any facial hair; if the face is clean-shaven keep it clean-shaven, and never change existing facial hair.',
    "Keep the same ears, clothing, background, lighting, framing and camera angle. Keep the client's natural hair color.",
    'Realistic hairline, professional barbershop finish, photorealistic, no text.',
  ].join(' ');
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

    const form = new FormData();
    form.append('prompt', prompt(corte));
    form.append('input_image_0', new Blob([Buffer.from(imagen, 'base64')], { type: 'image/jpeg' }), 'cliente.jpg');
    form.append('width', String(w));
    form.append('height', String(h));
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cuenta)}/ai/run/${MODELO}`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: form,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.success === false) {
      const msg = (j.errors && j.errors[0] && j.errors[0].message) || ('HTTP ' + r.status);
      if (r.status === 429 || /neuron|limit|quota|capacity/i.test(msg)) {
        return responder(res, 429, { error: 'Se acabaron las pruebas gratis de hoy. Vuelven a estar disponibles mañana.' });
      }
      return responder(res, 502, { error: 'El servicio de IA respondió: ' + msg });
    }
    const img = j.result && (j.result.image || (j.result.images && j.result.images[0]));
    if (!img) return responder(res, 422, { error: 'La IA no devolvió imagen. Prueba con otra foto frontal más clara.' });
    return responder(res, 200, { imagen: img, tipo: 'image/jpeg', modelo: MODELO });
  } catch (e) {
    return responder(res, e.status || 500, { error: e.message || 'Error' });
  }
};
