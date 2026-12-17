// Respaldo gratis desde el servidor: pide el corte a las demos públicas de Qwen-Image-Edit en Hugging Face.
// Se usa cuando el celular no puede conectarse directo (CORS). Con HF_TOKEN (cuenta gratis de Hugging Face) usa ese cupo.
const { responder, miembro, leerJSON, sb } = require('./_comun');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return responder(res, 405, { error: 'Usa POST' });
  try {
    const yo = await miembro(req, ['super', 'admin', 'barbero']);
    const b = await leerJSON(req);
    const imagen = String(b.imagen || '').replace(/^data:image\/\w+;base64,/, '');
    const corte = String(b.corte || '').trim().slice(0, 600);
    if (!imagen || imagen.length > 2_000_000 || !corte) return responder(res, 400, { error: 'Datos inválidos.' });
    const { ESPACIOS_QWEN, editarConGradio, textoQwen } = await import('../gradio-rest.mjs');
    const foto = new Blob([Buffer.from(imagen, 'base64')], { type: 'image/jpeg' });
    const errores = [];
    let cupo = true;
    for (const e of ESPACIOS_QWEN) {
      try {
        const url = await editarConGradio(e, foto, textoQwen(corte), { token: process.env.HF_TOKEN || null, espera: 50000 });
        const r = await fetch(url);
        if (!r.ok) throw new Error('descarga HTTP ' + r.status);
        const img = Buffer.from(await r.arrayBuffer()).toString('base64');
        try { await sb('/rest/v1/eventos', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ tipo: 'ia_gratis', detalle: 'Qwen (servidor) · ' + new URL(e.host).hostname.split('.')[0].slice(0, 60), usuario: yo.id }) }); } catch (x) { /* nada */ }
        return responder(res, 200, { imagen: img });
      } catch (err) { errores.push(err.message); if (!err.cupo) cupo = false; }
    }
    try { await sb('/rest/v1/eventos', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ tipo: 'ia_gratis', detalle: ('Qwen servidor falló: ' + errores.join(' | ')).slice(0, 118), usuario: yo.id }) }); } catch (x) { /* nada */ }
    return responder(res, cupo ? 429 : 502, { error: errores.join(' · ') });
  } catch (e) {
    return responder(res, e.status || 500, { error: e.message || 'Error' });
  }
};
