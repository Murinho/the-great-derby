# Música local de TV

La mejora solicitada añade una biblioteca por edición en **Admin → Transmisión →
Música de TV**. Subir un MP3 o WAV por vez, hasta 20 MiB por archivo y 20 canciones
por edición. La TV vuelve a consultar la biblioteca cada 10 segundos y al recuperar
el foco/conexión. No se incluyen canciones ni datos familiares en el repositorio.

En `/tv`, elegir canción y pulsar **Reproducir / Continuar**. **Pausar** conserva
la posición; **Detener** vuelve al principio. Cambiar de canción pausa la anterior;
pulsar Reproducir inicia la nueva. El volumen controla música y señal opcional de
salida; cero silencia ambos. La primera interacción con los controles habilita esa
señal cuando el navegador lo permite. Pantalla completa permanece disponible.
Los controles aparecen al mover el puntero o usar el teclado, también en bracket.
No hay botón de sonido ni consulta manual de estado en la TV.

La música continúa entre escenas. Cada TV conserva su propia reproducción local;
recargar, salir o cambiar de edición detiene el audio y exige nueva selección y
clic para reproducir. No hay autoplay, reproducción remota desde admin, playlist
automática, borrado de canciones ni cambios competitivos. Un archivo con cabecera
válida pero contenido dañado puede fallar al decodificar; la TV informa el error y
permite reintentar o elegir otra canción. Ensayar los archivos reales en la TV.

## Persistencia y entrega

Aplicar `pnpm db:migrate` con el migrador y reaplicar
`scripts/runtime-grants.sql` antes de iniciar el runtime actualizado. La migración
`0005_rapid_zarda.sql` crea solamente `broadcast_tracks` y sus constraints/FKs;
el snapshot Drizzle se revisó junto al SQL. El readiness comprueba esta tabla.
Metadata y bytes viven atómicamente en PostgreSQL: sin volumen nuevo ni servicios.
El respaldo de PostgreSQL ahora incluye hasta 400 MiB de audio por edición.

- `GET /api/editions/:editionId/audio`: `BroadcastTracks`, sin contenido binario.
- `PUT /api/admin/editions/:editionId/audio/:trackId`: un multipart `audio`;
  UUID estable por intención; devuelve `BroadcastTrack` después del commit.
- `GET/HEAD /api/editions/:editionId/audio/:trackId`: bytes privados autorizados,
  `Accept-Ranges: bytes`, rangos individuales 206 y rangos inválidos 416.

Lecturas con sesión autorizada para esa edición; escrituras solo admin, mismo
origen, autorizadas antes de leer el body y revalidadas bajo transacción Edition
primero. UUID, actor y fingerprint del nombre/contenido permiten repetir una subida
sin duplicar efectos; reutilizar UUID con otro archivo/actor devuelve 409.
El límite de biblioteca se comprueba bajo ese mismo lock. La UI conserva UUID y
archivo para reintentar tras timeout mientras el componente siga abierto. Tras
recargar, revisar la lista antes de volver a subir. No hay reintentos automáticos
de escrituras. El audio no modifica versiones competitivas ni escenas y no emite
SSE; se actualiza mediante consulta periódica independiente.

## Verificación

Pruebas unitarias de rangos/cabeceras; integración PostgreSQL para concurrencia,
reintentos, aislamiento de edición, permisos, CSRF, multipart inválido, límites y
GET/HEAD/rangos; E2E con WAV sintético para subida por consola y reproducción,
pausa, continuación, stop, cambio, volumen cero y recarga en una sesión TV separada.
Los WAV de prueba se generan en memoria. No se versionan canciones reales.

### Evidencia local (2026-12-22)

- Build, lint, format:check, typecheck y 211 pruebas unitarias: correctos.
- Integración completa sobre PostgreSQL dedicado: 189 pruebas correctas.
- `docker build -t derby:tv-audio .`: correcto; no se publicó ni desplegó.
- E2E de audio: correcto en Chromium y WebKit con HTTPS local, sesiones admin/TV
  independientes y WAV generado. Incluye descubrimiento de una nueva subida sin
  recargar y continuidad durante un cambio de escena.
- Las ocho pruebas visuales de TV (bracket y duelo, 1440/1080/4K): correctas.
- Capturas revisadas: [admin Chromium](../evidence/tv-audio/chromium/admin.png),
  [TV Chromium](../evidence/tv-audio/chromium/tv.png),
  [admin WebKit](../evidence/tv-audio/webkit/admin.png),
  [TV WebKit](../evidence/tv-audio/webkit/tv.png).

La ejecución amplia M07 tuvo 19 éxitos y 12 fallos: el timeout del nuevo test de
música se corrigió revelando los controles después de esperar la consulta periódica
(como haría el usuario), y el test completo de audio pasó después en ambos motores.
Quedan fuera de esta mejora 11 fallos en pruebas de participante: diez verificaciones
de altura del bracket y una búsqueda de «Actualizado» en una UI que ya no muestra
esa etiqueta. No se modificó el comportamiento de participante para ajustar esas
pruebas. La suite M07 completa no se declara verde.

Se aplicó la migración y se actualizaron grants en la base local de desarrollo.
Quedan pendientes ensayo físico con la TV/altavoces y los archivos elegidos por el
organizador, y los gates cloud que requieren autorización independiente.
