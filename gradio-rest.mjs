// Cliente mínimo de la API REST de Gradio 5 (sin librerías), para usar demos públicas de Hugging Face.
// Sirve en el navegador y en Node 18+ (fetch, FormData, Blob). Pasos: subir foto → pedir → leer el resultado (SSE).
export const ESPACIOS_QWEN = [
  { host: 'https://multimodalart-qwen-image-edit-fast.hf.space', api: 'infer', datos: (f, t) => [f, t, 0, true, 1, 8, false] },
  { host: 'https://qwen-qwen-image-edit.hf.space', api: 'infer', datos: (f, t) => [f, t, 0, true, 4, 50, false] },
];
export function textoQwen(descripcion) {
  return `Change only the hairstyle to: ${descripcion}. Keep exactly the same person: same face, identity, eyes, nose, mouth, skin, expression, ears, clothing, background, lighting and framing. Do not add a beard, mustache or any facial hair. Realistic natural hair with real texture, photorealistic, no text.`;
}
function fallo(paso, detalle, cupo = false) { const e = new Error(`${paso}: ${detalle}`); e.cupo = cupo; return e; }
const esCupo = m => /quota|exceeded|too many|limit|429/i.test(m || '');

// foto: Blob JPEG. Devuelve la URL de la imagen generada.
export async function editarConGradio(espacio, foto, texto, { token = null, espera = 55000 } = {}) {
  const cab = token ? { Authorization: 'Bearer ' + token } : {};
  const limite = () => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(espera) : undefined);
  // 1) subir la foto
  const fd = new FormData(); fd.append('files', foto, 'cliente.jpg');
  let r = await fetch(`${espacio.host}/gradio_api/upload`, { method: 'POST', body: fd, headers: cab, signal: limite() }).catch(e => { throw fallo('subir', e.message); });
  if (!r.ok) throw fallo('subir', 'HTTP ' + r.status, r.status === 429);
  const rutas = await r.json(), ruta = Array.isArray(rutas) ? rutas[0] : null;
  if (!ruta) throw fallo('subir', 'sin ruta');
  const archivo = { path: ruta, orig_name: 'cliente.jpg', mime_type: 'image/jpeg', meta: { _type: 'gradio.FileData' } };
  // 2) pedir la edición
  r = await fetch(`${espacio.host}/gradio_api/call/${espacio.api}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...cab }, body: JSON.stringify({ data: espacio.datos(archivo, texto) }), signal: limite(),
  }).catch(e => { throw fallo('pedir', e.message); });
  if (!r.ok) throw fallo('pedir', 'HTTP ' + r.status, r.status === 429);
  const { event_id: id } = await r.json();
  if (!id) throw fallo('pedir', 'sin event_id');
  // 3) esperar el resultado (Server-Sent Events)
  r = await fetch(`${espacio.host}/gradio_api/call/${espacio.api}/${id}`, { headers: cab, signal: limite() }).catch(e => { throw fallo('resultado', e.message); });
  if (!r.ok) throw fallo('resultado', 'HTTP ' + r.status);
  const texto2 = await r.text();
  let evento = null, ultimo = null;
  for (const linea of texto2.split('\n')) {
    if (linea.startsWith('event:')) evento = linea.slice(6).trim();
    else if (linea.startsWith('data:')) {
      const d = linea.slice(5).trim();
      if (evento === 'error') throw fallo('generar', d && d !== 'null' ? d.slice(0, 200) : 'error en la demo (¿sin cupo de GPU?)', esCupo(d) || d === 'null');
      if (evento === 'complete') ultimo = d;
    }
  }
  if (!ultimo) throw fallo('generar', 'la demo no terminó');
  const datos = JSON.parse(ultimo), img = datos && datos[0];
  const url = img && (img.url || (img.path ? `${espacio.host}/gradio_api/file=${img.path}` : null));
  if (!url) throw fallo('generar', 'sin imagen');
  return url;
}
