# Estudio Dueik

App web instalable (PWA) para barbería. Con 3 fotos analiza el rostro y el cráneo y recomienda corte y barba.
Todo corre en el celular: la cámara, la detección con MediaPipe y el almacenamiento. No necesita servidor propio.

- Cámara en vivo dentro de la app, con guías para foto frontal, perfil y desde arriba.
- MediaPipe en el celular: 478 puntos del rostro, separación de pelo y piel, y pose para el perfil.
- Forma del rostro, índice cefálico (dolico, meso o braquicéfalo), perfil, tercios, rasgos y temperamento.
- Modo pelo seco: descuenta el grosor estimado del pelo al medir el cráneo.
- Ajuste manual de cada punto con el dedo.
- Historial de clientes guardado en el celular (IndexedDB), respaldo exportable e importable.
- Funciona sin internet después de la primera carga.

## Publicación

Sitio estático, sin compilación. En Vercel: importar el repositorio con "Framework Preset: Other",
sin comando de build ni carpeta de salida. Cada cambio en la rama principal se publica solo.

## Archivos

| Archivo | Qué hace |
|---|---|
| `index.html` | Pantallas y estilos |
| `app.js` | Interfaz, cámara, MediaPipe, IndexedDB, respaldo, instalación |
| `medidas.js` | Cálculo puro: puntos, geometría, clasificación y recomendaciones (se prueba con Node) |
| `sw.js` | Modo sin conexión: guarda la app, la librería y los modelos |
| `manifest.webmanifest` | Datos para instalar la app |
| `vercel.json` | Cabeceras: permiso de cámara, caché del service worker |

## Precisión

Las medidas desde fotos son una aproximación profesional, no clínica. Con pelo seco, el tipo de cráneo es
orientativo y la ficha indica la precisión (alta, media o baja).

## Equipo y roles

| Rol | Puede |
|---|---|
| Superusuario | Todo. No se puede modificar ni borrar desde la app. |
| Administrador | Crear usuarios, cambiar roles, desactivar, dar clave nueva, borrar fichas. No toca al superusuario. |
| Barbero | Tomar fotos, analizar, editar fichas y usar el probador. No borra ni gestiona usuarios. |

El historial es compartido por toda la barbería. El registro público está cerrado: las cuentas las crea
un administrador en **Cuenta → Agregar usuario**. Cada persona cambia su clave en **Cuenta**.
SQL: `supabase.sql` y luego `supabase_equipo.sql`.

## Probador de cortes con IA

En la ficha, **Probar cortes con IA** genera la foto frontal del cliente con cortes recomendados, no
recomendados u otros descritos a mano, con comparador antes/después. Usa FLUX.2 [klein] en Cloudflare
Workers AI desde la función `api/probar.js`: el plan Free de Cloudflare da 10.000 neuronas diarias y,
al agotarse, se corta hasta el día siguiente sin cobrar. Las claves viven solo en Vercel.

Variables de entorno en Vercel: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CF_ACCOUNT_ID`,
`CF_API_TOKEN` (permiso Workers AI) y, opcional, `CF_IMAGE_MODEL`
(por defecto `@cf/black-forest-labs/flux-2-klein-4b`; `flux-2-klein-9b` da más calidad con menos pruebas al día).


## Cuentas de cliente

Desde el perfil de un cliente, cualquier miembro del equipo puede crear su **acceso** (correo y clave temporal).
El cliente entra con esa cuenta y solo ve **sus** análisis, fotos y cortes probados: la base de datos (reglas RLS en
`supabase_clientes.sql`) le impide leer los de otros clientes. No puede crear análisis ni usar el probador.
La cuenta queda ligada al nombre del cliente tal como está en el historial.

### Respaldo con Gemini (opcional)
Si se acaba el cupo gratis de Cloudflare, `api/probar.js` intenta con Gemini cuando existe la variable
`GEMINI_API_KEY` en Vercel (modelo por defecto `gemini-2.5-flash-image`, cambiable con `GEMINI_IMAGE_MODEL`).
Con Google AI Pro se pueden usar los créditos mensuales de Google Cloud para pagar esas imágenes.

## Invitados (registro propio)
Al abrir la app sin sesión aparece "Crear cuenta / Entrar / Probar sin cuenta". El registro (`api/registro.js`)
crea cuentas con rol `invitado`: solo ven y guardan sus propios análisis (reglas en Supabase). El equipo ve
todos los análisis de los invitados. La ficha se puede descargar como PDF (imprimir → Guardar como PDF) o HTML.

## Panel (Cuenta → abajo, solo super y admin)
La app registra eventos anónimos en `public.eventos` (visitas una vez por sesión, origen —Instagram, Facebook,
TikTok, `?ref=`—, dispositivo, cuentas creadas, instalaciones, compartidos, fichas PDF/HTML, colores, uso de IA).
La función `public.panel(dias)` los resume; además el panel muestra estadísticas de los análisis guardados.


## Cascada de IA del probador
Orden por defecto (`IA_ORDEN`): `cloudflare,grok,gemini,openai`. Cloudflare es gratis (alta calidad → rápida);
los demás son de pago y solo se usan si su clave existe en Vercel: `XAI_API_KEY` (Grok, modelo `grok-imagine-image-2.0`),
`GEMINI_API_KEY` (`gemini-2.5-flash-image`), `OPENAI_API_KEY` (`gpt-image-2`, calidad `medium`).
Claude y DeepSeek no generan imágenes, por eso no están.
- Respaldo gratis en el celular: si el servidor responde sin cupo o con error, el probador llama a una demo pública de
  **Qwen-Image-Edit** (Apache 2.0) en Hugging Face (`multimodalart/Qwen-Image-Edit-Fast`, luego `Qwen/Qwen-Image-Edit`)
  con `@gradio/client`. Usa el cupo gratis de GPU de cada celular. La calidad rápida de Cloudflare se genera a 768 px.
