// Probador de cortes: edita la foto del cliente con un modelo de imagen de Gemini.
// La clave de Gemini vive solo en el servidor (variable GEMINI_API_KEY en Vercel).
const { responder, miembro, leerJSON } = require('./_comun');

const MODELO = process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';

function prompt(corte) {
  return [
    'Edit this photo of a real barbershop client. Change ONLY the hairstyle on the head to:',
    corte + '.',
    'Keep the exact same person: same face, identity, facial features, skin tone, expression, eyes, ears, facial hair, clothing, background, lighting, framing and camera angle.',
    "Keep the client's natural hair color and texture. Realistic hairline and scalp, professional barbershop finish, photorealistic, no text, no watermark, no added accessories.",
  ].join(' ');
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return responder(res, 405, { error: 'Usa POST' });
  try {
    await miembro(req, ['super', 'admin', 'barbero']);
    if (!process.env.GEMINI_API_KEY) return responder(res, 500, { error: 'Falta configurar la clave de Gemini en el servidor.' });
    const b = await leerJSON(req);
    const imagen = String(b.imagen || '').replace(/^data:image\/\w+;base64,/, '');
    const corte = String(b.corte || '').trim().slice(0, 600);
    if (!imagen || imagen.length > 6_000_000) return responder(res, 400, { error: 'Foto inválida o muy grande.' });
    if (!corte) return responder(res, 400, { error: 'Falta el corte.' });

    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODELO)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt(corte) }, { inline_data: { mime_type: 'image/jpeg', data: imagen } }] }],
        generationConfig: { responseModalities: ['IMAGE'] },
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = (j.error && j.error.message) || ('HTTP ' + r.status);
      return responder(res, 502, { error: 'El servicio de IA respondió: ' + msg });
    }
    const partes = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
    const img = partes.find(p => p.inlineData || p.inline_data);
    if (!img) {
      const razon = (j.candidates && j.candidates[0] && j.candidates[0].finishReason) || (j.promptFeedback && j.promptFeedback.blockReason) || 'sin imagen';
      return responder(res, 422, { error: 'La IA no devolvió imagen (' + razon + '). Prueba con otra foto frontal más clara.' });
    }
    const d = img.inlineData || img.inline_data;
    return responder(res, 200, { imagen: d.data, tipo: d.mimeType || d.mime_type || 'image/png', modelo: MODELO });
  } catch (e) {
    return responder(res, e.status || 500, { error: e.message || 'Error' });
  }
};
