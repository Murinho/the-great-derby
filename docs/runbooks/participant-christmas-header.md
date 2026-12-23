# Cabecera navideña de participantes

## Alcance

Cambio visual de `ParticipantMasthead`, compartido por las pestañas de participante.
Conserva título, subtítulo, edición dinámica, tipografía, posiciones, altura,
fondo verde y borde dorado originales. La referencia adjunta guía únicamente la
composición botánica; el texto sigue renderizado por React.

Un WebP local transparente de 900 × 600 px (166 608 bytes) se reutiliza en dos
esquinas, con distinta escala y orientación. La derecha es más abundante y la
izquierda discreta. No requiere dependencias ni peticiones de imágenes externas.
Las imágenes quedan fuera del flujo y del árbol accesible, sin eventos de puntero.
El recorte del header y una capa localizada de verde protegen el texto; las capas
de contenido permanecen encima de la decoración.

## Evidencia y validación

Capturas de Chromium con datos de ensayo existentes, sin escrituras a la BD:

- [Original, 390 px](../evidence/participant-christmas-header/before-390.png).
- Rediseño: [320 px](../evidence/participant-christmas-header/after-320.png),
  [375 px](../evidence/participant-christmas-header/after-375.png),
  [390 px](../evidence/participant-christmas-header/after-390.png),
  [430 px](../evidence/participant-christmas-header/after-430.png) y
  [1200 px](../evidence/participant-christmas-header/after-1200.png).
- Revisión visual de las cinco capturas: ambos arreglos contenidos, texto completo
  y legible, espacio central tranquilo y borde dorado conservado.
- Comparación automática antes/después: igualdad de alturas de cabecera, fuentes,
  pesos, tamaños, interlineado, espaciado, color, alineación y rectángulos de texto
  en los cinco anchos. Sin desbordamiento horizontal.
- [Contraste medido](../evidence/participant-christmas-header/contrast.json):
  mínimo 11.07:1. Se ocultó solo el color de los textos para capturar el fondo
  compuesto; se calculó el contraste del marfil original contra cada píxel del
  fondo dentro de los rectángulos reales de texto, incluyendo follaje y gradiente.
- `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: correctos.
- `pnpm test`: 200 pruebas correctas.
- `pnpm test:e2e:participant`: 36 pruebas correctas, incluyendo edición dinámica,
  navegación entre pestañas y composición en los cuatro anchos móviles requeridos.

La validación visual documentada corresponde a Chromium; no se ejecutaron
integración de PostgreSQL, suites que reinicializan BD ni Docker porque este
cambio afecta solo a presentación y un recurso estático.

## Procedencia del recurso

Generado con la herramienta integrada `image_gen`, con transparencia solicitada y
comprobada en el archivo. Optimización a WebP con alpha preservado. Recurso final:
`apps/web/src/assets/christmas-greenery.webp`.

Prompt final utilizado:

> Create one photorealistic Christmas botanical corner cutout for a premium mobile website header. Genuinely transparent background with alpha, no solid backdrop. Composition: an organic asymmetrical arrangement rooted densely at the UPPER RIGHT corner, with natural evergreen pine sprays extending LEFT along the top edge and slender sprigs cascading DOWN along the right edge, leaving the LOWER LEFT completely empty transparent space. Realistic deep forest-green mistletoe-like oval leaves mixed with finely detailed pine needles, a few small clusters of rich natural red Christmas berries and one small brown pinecone near the upper right. Similar to elegant real botanical Christmas editorial photography, soft natural highlights, delicate shadows within foliage, subtle leaf veins and needle texture, sophisticated muted colors. Top-down photograph, crisp high-resolution fine edges. Arrangement should occupy the upper and right portions of a landscape 3:2 canvas, like an airy L shape, not a wreath or bouquet. No text, lettering, typography, frame, ribbons, ornaments, glitter, snow, glow or ground shadow. This is ONLY decorative foliage; do not create a website, header background or any text.
