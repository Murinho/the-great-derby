# Música local de TV

La mejora solicitada añade una biblioteca por edición en **Admin → Transmisión →
Música de TV**. Subir un MP3 o WAV por vez, hasta 20 MiB por archivo y 20 canciones
por edición. La TV vuelve a consultar la biblioteca cada 10 segundos y al recuperar
el foco/conexión. No se incluyen canciones ni datos familiares en el repositorio.

En `/tv`, elegir canción y pulsar **Reproducir / Continuar**. **Pausar** conserva
la posición. No hay botón Detener independiente. Cambiar de canción pausa la anterior;
pulsar Reproducir inicia la nueva. El volumen controla música y señal opcional de
salida; cero silencia ambos. La primera interacción con los controles habilita esa
señal cuando el navegador lo permite. Pantalla completa permanece disponible.
Los controles aparecen al mover el puntero o usar el teclado, también en bracket.
No hay botón de sonido ni consulta manual de estado en la TV.

La música continúa entre escenas. Cada TV conserva su propia reproducción local;
recargar, salir o cambiar de edición detiene el audio y exige nueva selección y
clic para reproducir. No hay autoplay, reproducción remota desde admin, playlist
automática ni cambios competitivos. En Admin, **Eliminar** retira la canción y su
contenido de audio. La TV detiene una canción eliminada y limpia su selección al
recibir la siguiente consulta de biblioteca (hasta 10 s con conexión). Un archivo
con cabecera válida pero contenido dañado puede fallar al decodificar; la TV informa el error y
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
