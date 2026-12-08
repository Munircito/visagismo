# Visagismo Dueik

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
