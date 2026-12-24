# Música de TV desde administración

En **Admin → Transmisión → Música de TV**, seleccionar una canción, pulsar
**Reproducir / Continuar** o **Pausar**, y ajustar **Volumen de TV** entre 0 y 100%.
El volumen se confirma al soltar el deslizador o una tecla de ajuste. La consola
controla todas las TV de la edición y no reproduce audio en el equipo del admin.
Subir un MP3 o WAV por vez, hasta 20 MiB y 20 canciones por edición.

La TV solo muestra **Pantalla completa**. El botón también intenta habilitar el
reproductor y la señal de salida en la misma interacción. Si el navegador bloquea
el audio, seleccionar y reproducir la canción desde admin y pulsar ese botón en
la TV. Si ya está a pantalla completa, el botón alterna ese modo. No se garantiza
que el navegador permita reproducción remota sin esa interacción: se respeta su
política y se muestra un mensaje de bloqueo. Véase la documentación de
[autoplay](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay).

La pausa conserva la posición de cada TV y continuar la retoma. Al terminar el
archivo, Reproducir lo inicia de nuevo. La selección de otra canción pausa la
anterior y prepara la nueva. El volumen controla música y señal opcional de
salida; cero silencia ambos. La música continúa entre escenas y al recargar o
cerrar la consola. Recargar la TV mantiene la selección y el volumen compartidos,
pero su posición local vuelve al inicio; si la orden vigente es reproducir,
intenta iniciarla sujeto a los permisos del navegador. Salir de la TV o cambiar
su edición libera el reproductor. No hay playlist automática.

Las órdenes se consultan cada dos segundos, también en pestañas en segundo plano
cuando el navegador permite sus temporizadores, y al recuperar foco/conexión.
Son estado deseado, no una confirmación de altavoces ni sincronización exacta entre
dispositivos. La posición local no se envía al servidor. Ante una pérdida de red,
la TV mantiene el último audio hasta poder consultar la orden vigente. Las
escrituras offline se bloquean. Eliminar la canción seleccionada limpia la orden
y detiene las TV en su próxima consulta exitosa. Archivos con cabecera válida y
contenido dañado muestran un error local; reintentar desde admin o elegir otro.
No se incluyen canciones ni datos familiares en el repositorio.

## Control remoto y actualización

La decisión solicitada por el organizador se registra en
[control de audio desde admin](../decisions/2026-12-24-admin-tv-audio.md).
Aplicar la nueva migración **0007_wild_blue_marvel.sql** con
`MIGRATION_DATABASE_URL` mediante `pnpm db:migrate`, reaplicar
`scripts/runtime-grants.sql` y reconstruir servidor/SPA juntos. El readiness
rechaza el esquema anterior; no aplicar resets ni modificar migraciones previas.

- `GET /api/editions/:editionId/audio/playback`: `BroadcastAudioPlayback` con
  selección, reproducción solicitada, volumen, versiones y timestamps.
- `PUT /api/admin/editions/:editionId/audio/playback`: `BroadcastAudioInput`,
  `expectedVersion` y orden `select`, `play`, `pause` o `volume`. Devuelve el
  estado confirmado después del commit. Lectura autorizada por edición;
  escritura solo admin, origen exacto y autorización revalidada bajo lock Edition.
- `broadcast_audio_playback` conserva una fila por edición. Las FKs restringen
  la selección a un archivo de esa edición. Seleccionar un archivo eliminado o
  ajeno falla; eliminar el seleccionado lo limpia en la misma transacción.
- `version` y `transportVersion` son BIGINT/strings canónicos. La segunda avanza
  solo en selección/reproducción/pausa/eliminación; ajustar volumen o consultar
  estado no reinicia ni reanuda la canción. Lecturas atrasadas se descartan.
- Cada escritura exige la versión observada. Dos órdenes concurrentes con la
  misma versión permiten un solo commit; una repetición atrasada devuelve 409
  `STALE_COMMAND` y no altera una orden posterior. No hay retry automático.
  Tras una respuesta incierta, la consola reconsulta el estado y avisa al admin;
  no afirma que la orden falló ni vuelve a enviarla silenciosamente.

El audio no modifica versiones competitivas, escenas, wallets ni resultados y no
abre otra conexión SSE. La consulta periódica es independiente del transporte de
competición; no implica una garantía de capacidad cloud.

Si aparece **«No se pudo actualizar el control de audio. Reintentando…»** y la
biblioteca sigue cargando, comprobar los permisos del runtime sobre
`broadcast_audio_playback`. Aplicar la migración con el propietario no concede
permisos automáticamente al runtime. Reaplicar `scripts/runtime-grants.sql` con
el migrador, como indica la actualización anterior; no recrear la tabla ni borrar
canciones. La consola vuelve a consultar automáticamente.

Corrección local del 2026-12-24: la tabla existía y el runtime carecía de SELECT,
INSERT y UPDATE. Se concedieron únicamente esos permisos sobre esa tabla. La
consola abierta confirmó selección, reproducción, pausa y cambio de volumen; se
verificó su persistencia usando la conexión runtime. Sin cambios de código de la
aplicación ni migraciones nuevas. No se modificó el entorno cloud.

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

La migración `0006_uneven_wildside.sql` añade `deleted_at` y adapta únicamente el
CHECK de tamaño. Las filas existentes permanecen activas. Se revisaron SQL y
snapshot; no se modificó la migración 0005 ya aplicada.

- `DELETE /api/admin/editions/:editionId/audio/:trackId`: admin, mismo origen;
  204 tras commit, repetible sin efectos adicionales. Bloquea Edition y revalida
  sesión dentro de la transacción. Desconocido en esa edición también devuelve 204.
- El borrado vacía el contenido y conserva UUID/fingerprint/metadata como comprobante
  de eliminación. Ni un retry concurrente ni uno tardío de PUT puede restaurarlo;
  PUT del mismo UUID eliminado devuelve 409 `AUDIO_TRACK_DELETED`. Una nueva subida
  intencional utiliza UUID nuevo. No se modifica competencia, escenas ni versiones.
- Listado, lectura de audio y límite de 20 canciones excluyen las eliminadas.
  Un archivo eliminado devuelve 404 y libera una plaza en la biblioteca.

## Verificación

Pruebas unitarias de rangos/cabeceras; integración PostgreSQL para concurrencia,
reintentos, aislamiento de edición, permisos, CSRF, multipart inválido, límites y
GET/HEAD/rangos; E2E con WAV sintético para subida por consola y reproducción,
pausa, continuación, cambio, eliminación, volumen 0/1 y recarga en una sesión TV
separada.
Los WAV de prueba se generan en memoria. No se versionan canciones reales.

### Control remoto: evidencia local (2026-12-24)

- Build, lint, format:check y typecheck: correctos; 235 pruebas unitarias y 208
  de integración completas correctas. Integración utilizó PostgreSQL local en
  una base nueva y descartable terminada en `_test`, eliminada al terminar.
- SQL y snapshot 0007 revisados: una tabla nueva, dos FKs explícitas; ninguna
  tabla existente cambia. Lecturas autorizadas, CSRF, selección ajena/eliminada,
  límites de volumen, concurrencia y versiones superiores a Number seguro cubiertos.
- E2E real de audio correcto en Chromium y WebKit sobre HTTPS local, con sesiones
  separadas de admin/familia y WAV silencioso creado en memoria. Comprueba subida
  demorada 16 s, ausencia de reproducción en admin, único botón en TV, selección,
  pausa/continuación, continuidad entre escenas, volumen 0/100, respuesta perdida
  después del commit sin segunda escritura, bloqueo de play y recuperación con
  Pantalla completa, finalización/reproducción, recargas y eliminación activa.
- Las 22 regresiones de escenas TV (bracket, duelos, clasificación y continuidad
  de presentaciones) pasan con fixtures sin backend adaptados al control remoto.
- Consola verificada a 360, 390 y 430 px sin desbordamiento horizontal; capturas
  nuevas en [Chromium](../evidence/tv-audio-remote/chromium/admin.png) y
  [WebKit](../evidence/tv-audio-remote/webkit/admin.png), con
  [móvil de 360 px](../evidence/tv-audio-remote/webkit/admin-360.png) y
  [TV con solo Pantalla completa](../evidence/tv-audio-remote/chromium/tv.png).
- No se desplegó ni se aplicó la migración a desarrollo/producción. Docker build,
  ensayo de capacidad con la consulta adicional y TV/altavoces físicos no se
  repitieron en este cambio; el gate cloud permanece separado.

Los apartados fechados siguientes conservan evidencia histórica de la biblioteca
y del reproductor local anterior, reemplazado por el control remoto descrito arriba.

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

### Ajustes posteriores (2026-12-22)

Se retiró Detener, conservando el toggle Reproducir/Pausar/Continuar. Las etiquetas
Volumen/Canción se centran verticalmente y el range ya no hereda padding de inputs
de formulario. Se usa paso 0.01 y se verifican ambos extremos con drag real y con
teclado. La prueba E2E comprueba también alineación y borrado de la canción activa.
La prueba de integración cubre autorización/CSRF, aislamiento por edición,
eliminación repetida, carrera con retry de upload, bytes vacíos y plaza liberada.

Validación de estos ajustes: build, lint, format:check, typecheck, 211 unitarias y
190 pruebas de integración completas correctos; E2E de audio correcto en Chromium
y WebKit con HTTPS local; Docker build correcto. Capturas actualizadas arriba.
Migración 0006 aplicada localmente y health/ready correcto. La suite M07 amplia no
se repitió; conserva las limitaciones documentadas en la entrega anterior. El
ensayo físico y el gate cloud siguen pendientes.

### Corrección de timeouts de producción (2026-12-23)

Se reprodujo un HTTP 500 al guardar audio con una escritura de 1.2 s y los
timeouts runtime de 1 s. Las pruebas anteriores usaban un pool sin esos límites
y archivos pequeños; por eso no detectaban el fallo. Este comportamiento es
compatible con el error de subida observado aproximadamente a los 2 s en Render;
no se inspeccionó la base ni los logs de producción.

Las consultas que transfieren contenido binario de música usan ahora un límite
PostgreSQL de 15 s y uno de node-postgres de 20 s. El primero se aplica con
`SET LOCAL` dentro de la transacción y desaparece tanto al confirmar como al
revertir. El resto de consultas conserva el presupuesto de 1 s. No cambian los
locks, autorización, límites de biblioteca ni comprobantes de subida/eliminación.
La subida desde el navegador dispone de hasta 5 minutos para enviar el archivo
y recibir confirmación; el resto de peticiones conserva el límite de 15 s.
No hay retry automático y se conserva el mismo UUID tras un resultado incierto.

Esta corrección no requiere migraciones, variables nuevas ni almacenamiento
externo. Reconstruir y desplegar juntos servidor y SPA. Tras desplegar, subir un
MP3/WAV desde Transmisión, comprobar su aparición y reproducción en una sesión TV
y eliminarlo para verificar que desaparece de ambas vistas. Si persiste un error,
registrar HTTP status, código del error y requestId de la respuesta de subida,
sin compartir cookies, contenido del archivo ni credenciales. Las migraciones
0005/0006 y los grants indicados arriba siguen siendo prerrequisitos existentes.

Regresiones añadidas: escritura mayor de 1 s con límites runtime reales, retry
sin duplicación, restauración del timeout tras commit/rollback y ausencia de fila
tras fallo; subida por HTTP de 20 MiB de bytes sintéticos no compresibles con
lectura idéntica; confirmación de subida demorada 16 s en navegador.

Verificación local: build, lint, format:check, typecheck, 211 pruebas unitarias y
192 de integración completas correctos. Las seis pruebas de audio se volvieron
a ejecutar con cinco conexiones y timeouts runtime: correctas. El flujo E2E de
audio pasó en Chromium y WebKit con HTTPS, incluyendo demora de 16 s, reproducción,
pausa, cambio y eliminación de canción. Docker build con frozen lockfile correcto.
La primera simulación de demora mediante `route.fetch` alteraba el multipart de
WebKit; se sustituyó por una demora del fetch nativo, sin reconstruir su body.
No se repitió la suite M07 completa ni se desplegó o verificó Render desde aquí.
