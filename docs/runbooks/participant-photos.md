# Fotos de participantes

Decisión aprobada por el organizador en la solicitud de esta entrega: sustituir el
catálogo ilustrado por una foto opcional canónica de Participant. No cambia reglas
competitivas, nombres históricos, Elo, apuestas ni resultados. Los snapshots de
Notion y los reportes de milestones anteriores conservan su valor histórico.

Aplicar `0004_participant_photos.sql` con `pnpm db:migrate` y MIGRATION_DATABASE_URL,
y reaplicar `scripts/runtime-grants.sql` con el migrador antes del nuevo runtime.
No modifica migraciones anteriores. Detener el runtime previo, migrar, aplicar grants
y arrancar el nuevo binario; no mezclar clientes/runtimes de ambas versiones. `participants.photo_key` es UUID nullable;
`participant_photo_files` registra archivos pendientes/activos para recuperación.
Las columnas antiguas `default_character` y `character` quedan **inactivas** con
valor por defecto vacío: no se usan ni escriben desde la aplicación. Se retienen
para permitir desplegar con conservación de historia y rollback del binario previo.
Retirarlas en una migración posterior, solo cuando no haya runtimes antiguos y se
haya descartado rollback de versión. No reescribir JSON histórico: el adaptador de
lectura elimina el campo ilustrado. Participantes existentes empiezan sin foto.

## Almacenamiento y operación

`PHOTO_STORAGE_DIR` debe ser un path absoluto persistente y es obligatorio en
producción. Localmente se usa `private/photos` relativo al cwd del servidor,
ignorado por Git/Docker. Nunca usar esa carpeta efímera como almacenamiento de
producción. El runtime necesita lectura/escritura y el volumen debe pertenecer al
UID/GID del usuario node (1000). Un solo proceso servidor, como SSE actual.

Docker declara `/var/lib/derby/photos` como volumen, crea directorio propiedad de
node y configura PHOTO_STORAGE_DIR. Usar un volumen **con nombre** para conservar
fotos al reemplazar contenedores:

```sh
docker volume create derby_photos
# Añadir al docker run existente:
# -v derby_photos:/var/lib/derby/photos
```

`render.yaml` declara el montaje persistente equivalente como propuesta sin aplicar.
No se ha provisionado, contratado ni desplegado nada. La creación de recursos
cloud sigue requiriendo autorización. Respaldar/restaurar PostgreSQL y el volumen
juntos, con acceso privado; el export lógico no contiene bytes de fotos.
No montar el volumen en el servidor estático ni exponerlo por el proxy.
El proxy debe permitir 5 MiB + 64 KiB de multipart y conservar Origin/cookies;
Vite ya proxifica todo `/api`. No agregar caché pública para imágenes.

## Contrato y protección

POST `/api/participants/:participantId/photo`: multipart con un archivo `photo`
y un campo JSON `crop` `{x,y,size}`. Coordenadas enteras de píxeles de la imagen
**después** de orientación EXIF, origen superior izquierdo y recorte cuadrado.
DELETE en esa misma ruta es inofensivo si ya está vacía. Devuelven
`{photo: null | {url}}`; URL única por reemplazo. No hay IDs de almacenamiento
separados, paths internos, bytes ni base64 en DTO/eventos.

JPEG/PNG/WebP estáticos, hasta 5 242 880 bytes y 24 000 000 píxeles decodificados.
Límites de archivo y request completo aplicados mientras se recibe, con 64 KiB
para multipart; un archivo, un campo y dos partes. Contenido validado por Sharp,
rechazo de SVG/GIF/APNG/WebP animado, datos corruptos y recortes inválidos.
Sharp: caché desactivada, concurrencia libvips 1, máximo un procesamiento activo
(429 para exceso, sin cola), timeout de 10 s por pipeline. Se orienta, recorta,
reduce hasta 1024 cuadrados sin ampliar, aplana sobre crema #f4eedf y produce
JPEG sRGB calidad 85 sin EXIF/ICC/metadatos. Se descarta el original.

GET de la URL autentica cada lectura: admin global, dueño o participantes de una
edición compartida; family solo participantes de su edición. Sin credenciales en
URL. JPEG con nosniff y `private, no-store`. Referencia obsoleta/archivo ausente: 404
con fallback de iniciales. Mutaciones solo dueño/admin, revalidación de sesión en
transacción y CSRF Origin/Sec-Fetch-Site como el resto de la API.

## Consistencia y limpieza

Registro PG antes de crear un archivo único; fsync antes de referenciarlo.
Transacción READ COMMITTED: Edition en orden, cuenta/sesión, Participant;
cambio de referencia y versiones de las ediciones atómicos. Un reemplazo fallido
conserva la foto anterior. No se reutiliza ningún key/URL, ni se sobrescriben fotos.
El registro previo permite recuperar escrituras interrumpidas o COMMIT incierto.

Limpieza al arrancar y cada minuto: máximo 50 registros no referenciados, con una
hora de gracia, locks SKIP LOCKED y segunda comprobación de referencia. Elimina
archivo antes del registro; ENOENT es éxito. Fallos se registran sin paths/datos
sensibles y reintentan en la siguiente pasada. La misma política retira archivos
anteriores y nuevos huérfanos por fallo de storage/BD; nunca revierte un perfil
confirmado por fallo de limpieza. Tras una indisponibilidad prolongada, la limpieza
progresa por lotes de 50/minuto; vigilar espacio del volumen y logs operacionales.

Después del commit, `state.changed` del SSE existente invalida snapshots y
directorio. Las proyecciones de odds/resultados y ediciones finalizadas hidratan
solo la foto actual desde Participant, conservando sus hechos/nombres históricos.
El iniciador actualiza la foto desde la respuesta e invalida Query. Directorios
admin sin edición seleccionada reconsultan cada 15 s, sin un segundo transporte.
TV reconsulta mediante SSE y recuperación/polling existente, sin recarga manual.

Las cargas no reintentan automáticamente. Después de timeout, consultar el estado
antes de reintentar manualmente; la operación puede haberse confirmado. No se
transmiten escrituras offline. Cancelar/seleccionar un archivo no cambia el perfil.

## Evidencia local de esta entrega

- Instalación con lockfile frozen, build, lint, format:check y typecheck: correctos.
- Unit/contratos: 209 pruebas correctas. Incluyen orientación/crop por píxeles,
  formatos, metadatos, transparencia, animación WebP/APNG y límite decodificado.
- Integración PostgreSQL dedicada `_test`: 184 pruebas correctas. Incluye ownership,
  CSRF, family de lectura, sesiones revocadas, acceso a imágenes, límites streaming,
  concurrencia, fallos de storage/BD, reintento de limpieza y archivo ausente.
- `pnpm test:e2e`: 43 escenarios existentes + un escenario de fotos correctos.
  La suite de fotos se aísla para no competir con otra edición activa del fixture.
- `pnpm test:e2e:photos`, ampliado: correcto. Admin antes del primer login, cambio
  de objetivo admin, recorte, cancelar, error/retry, reemplazo propio sin perder
  campos sin guardar, eliminación admin/propia, fallback roto y recuperación,
  actualización SSE en TV y comprobación móvil de 320/360/390 px.
- Revisión visual de capturas sintéticas de Perfil 360 px, admin 1280 px y TV
  1920×1080, con nombre largo, foto y fallback de iniciales mezclados.
  Capturas temporales en `test-results/photos-*/`, no se versionan fotos.
- `docker build -t derby:participant-photos .`: correcto; no deployment.
- Suite ampliada `pnpm test:e2e:m07`: 16/27 correctos. Los otros once fallan por
  el selector antiguo «Actualizado» (un escenario) o por esperar que el bracket
  quede dentro de los primeros 850 px del documento (diez variantes).
  Se reprodujeron ambos tipos de fallo, incluido el mismo bound 1541.6875 px,
  en un worktree limpio de HEAD original `4f7dbdb`, antes de estos cambios.
  El escenario amplio de transmisión no alcanza sus pasos posteriores debido a
  ese selector; esas etapas quedan sin verificar en esta ejecución. No se han
  modificado pantallas o tests ajenos para ocultar esos fallos preexistentes.

Pendiente operacional: aplicar migración/grants con el migrador y montar/proteger
el volumen persistente al instalar la entrega. No se migró la base de desarrollo
ni se contrató infraestructura. Verificación cloud, WebKit y cámara física móvil
no ejecutadas; Chromium y los archivos sintéticos se comprobaron localmente.

## Corrección de cargas multipart por red — 2026-12-22

Se reprodujo un bloqueo con un JPEG sintético de más de 64 KiB enviado por HTTP
real. El contador de tamaño anterior añadía un Transform en preParsing, pero
@fastify/multipart consume req.raw directamente. El Transform quedaba sin lector,
su búfer aplicaba backpressure y detenía la subida. Los fixtures originales de
color plano eran demasiado pequeños para detectar este fallo.

El parser multipart es ahora el único consumidor del cuerpo. Después de iniciar
su iterador se observan los bytes del mismo req.raw para aplicar el límite total,
sin añadir otro stream. Al excederlo se interrumpe el parser con error 413 y se
descarta el resto del transporte sin acumular ni procesar la imagen. Se retira el
observador al terminar o fallar. Se mantienen límites de archivo, multipart,
procesamiento, autenticación, CSRF y persistencia.

Regresiones añadidas: JPEG con varios chunks por HTTP real, exceso de preámbulo
multipart por transferencia chunked sin Content-Length y siguiente petición válida.
El E2E de fotos utiliza ahora un JPEG de tamaño real, superior a 64 KiB. Se comprobó
por HTTP y por HTTPS → Caddy → Vite → API sobre la BD dedicada de pruebas, usando
la CA local existente para validar TLS. Las cargas, reemplazos, eliminación,
recuperación de errores y actualización en TV pasaron en ambas rutas.

playwright.photos.config.ts admite E2E_ORIGIN para ese proxy de pruebas. Cuando
Node necesita confianza explícita, NODE_EXTRA_CA_CERTS debe apuntar al certificado
público de la CA local, nunca a su clave. No se omite la validación TLS. Los proxies
adicionales usados en la comprobación se retiraron al terminar.

El mensaje de Caddy «storage cleaning happened too recently» es mantenimiento TLS.
La cancelación de GET /events también se observó al cerrar/reabrir páginas durante
el E2E correcto; no identifica por sí sola un fallo de POST /photo. No fue necesario
cambiar la configuración del proxy de la aplicación para corregir esta subida.

Resultado de esta corrección: build, lint, format:check y typecheck correctos;
209 pruebas unitarias y 186 pruebas de integración correctas. El escenario E2E
completo de fotos pasó por HTTP y por la cadena HTTPS/Caddy/Vite/API con validación
TLS activa. El servidor de desarrollo recargó el código corregido; no requiere
nueva migración, cambios de permisos ni modificación de la configuración LAN.
