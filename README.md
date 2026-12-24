# Gran Derby Navideño 2026

Aplicación del torneo familiar de carreras físicas. Derby Coins son puntos ficticios
sin valor monetario. M01–M07 implementados localmente: acceso, cuentas, preparación de torneo,
bracket, inicio atómico, SSE, cuotas, intentos y liquidación de pronósticos. Evidencia local en
[reporte M02](docs/runbooks/m02-report.md) y [reporte M03](docs/runbooks/m03-report.md).
El propietario informa un despliegue existente en Render. Los reportes de milestones
conservan su evidencia histórica local; el [ensayo de rendimiento](docs/runbooks/performance-reliability.md)
no verifica la configuración ni la capacidad del entorno cloud.

## Requisitos y stack

Node **26.13.1 LTS (Lithium)**, pnpm **10.34.10**, Docker Desktop/Compose.
Compatible con macOS Apple Silicon y Linux. React/Vite/Tailwind/React Router/
TanStack Query; Fastify/Pino/Zod; PostgreSQL 18.1/Drizzle/node-postgres.
Versiones exactas en package.json por workspace y pnpm-lock.yaml.
Vitest/fast-check, Playwright, Biome y GitHub Actions.

## Desde cero

```sh
nvm install
npm install --global pnpm@10.34.10
pnpm install --frozen-lockfile
cp .env.example .env
# Completar APP_ORIGIN y los tres secretos independientes según la sección M02.
docker compose up -d --wait
pnpm db:migrate
# Solo credenciales ficticias locales; producción requiere secret propio.
docker compose exec -T postgres psql -U derby -d derby -c "CREATE ROLE derby_runtime LOGIN PASSWORD 'local_only'"
docker compose exec -T postgres psql -U derby -d derby < scripts/runtime-grants.sql
pnpm build
pnpm dev
```

Web Vite en http://localhost:5173; backend en http://localhost:3000.
Rutas `/`, `/admin`, `/tv`. Vite proxifica `/api` y `/health` al backend.
Swagger UI solo en desarrollo: http://localhost:3000/docs.
GET `/health/live` devuelve 200 sin BD; GET `/health/ready` devuelve 200 con BD y
503 al fallar o vencer timeout. Auth/cuentas y las 15 rutas de M03 requieren las
variables descritas abajo. OpenAPI 0.7.0 incluye 59 métodos sobre 54 paths. M05 añade intentos, resultados y
liquidación atómica con cambios efectivos de Elo.

## Variables

`.env` solo se carga desde scripts de desarrollo/arranque/migración; jamás se copia
a la imagen. `DATABASE_URL`: rol runtime restringido. `MIGRATION_DATABASE_URL`:
propietario que aplica DDL, separado del runtime. `TEST_DATABASE_URL`: base
exclusiva terminada en `_test`, descartable. `NODE_ENV`: development/test/production;
`HOST`: 0.0.0.0; `PORT`: 3000 (configurable). Pool: cinco conexiones; timeouts de
conexión/statement/query de 1 s por defecto y presupuesto readiness de 1.5 s.

Compose persiste desarrollo en volumen `postgres` y mantiene tests en tmpfs en
puerto 5433. `docker compose down` conserva desarrollo; no usar `down -v` con datos
que deban preservarse. Las contraseñas de ejemplo son exclusivamente locales.

## Comandos

| Comando                             | Responsabilidad                                          |
| ----------------------------------- | -------------------------------------------------------- |
| `pnpm dev`                          | Vite y backend en watch                                  |
| `pnpm build`                        | Contratos, dominio, servidor y SPA                       |
| `NODE_ENV=production pnpm start`    | Fastify sirve SPA y API del mismo origen                 |
| `pnpm lint`                         | Biome lint                                               |
| `pnpm format` / `pnpm format:check` | Formatear / comprobar formato                            |
| `pnpm typecheck`                    | TypeScript strict por workspace                          |
| `pnpm test`                         | Unit y propiedades de contratos/configuración            |
| `pnpm test:integration`             | PostgreSQL real y Fastify inject; requiere build web     |
| `pnpm test:e2e`                     | Chromium, deep links, recargas y navegación              |
| `pnpm test:e2e:m04`                 | Control, pronósticos, recuperación y saldo privado       |
| `pnpm db:generate`                  | Drizzle Kit; revisar SQL antes de aceptar                |
| `pnpm db:migrate`                   | Migraciones versionadas con rol migrador                 |
| `pnpm perf:local`                   | Ensayo HTTP/SSE/navegador sobre una BD local descartable |

```sh
pnpm build
pnpm test
TEST_DATABASE_URL=postgres://derby:local_only@localhost:5433/derby_test pnpm test:integration
pnpm exec playwright install chromium
pnpm test:e2e
```

**Integración elimina los schemas public/drizzle de la base `_test`.** Utilizar
exclusivamente la base descartable proporcionada; nunca datos reales.

El arnés de rendimiento también rehace schemas y exige `PERF_DATABASE_URL` local
terminada en `_test`. Usar una base separada de integración/E2E; comandos, métricas
y límites del ensayo en [rendimiento y fiabilidad](docs/runbooks/performance-reliability.md).

Ejecutar las suites con `pnpm` y TEST_DATABASE_URL explícita, como arriba. El atajo
`node --env-file=.env --run=...` no propaga las variables del archivo al script en
el Node utilizado aquí; no usarlo como sustituto para configurar la base de pruebas.

Las 14 tablas están en `apps/server/src/db/schema.ts`; primera migración crea
columnas/enums/PK/UQ/CHECK/índices y segunda añade todas las FK tras las claves
candidatas, incluyendo ciclos. Drizzle snapshots representan el esquema completo.
No usar schema push. No seeds económicos. Actualizar y revisar permisos con
`scripts/runtime-grants.sql` después de migrar. El runtime no recibe privilegios
DDL ni UPDATE/DELETE/TRUNCATE de `wallet_transactions`; no hacerlo miembro del owner.

## Producción local y Docker

```sh
NODE_ENV=production pnpm start
# En otra terminal, detener el servidor anterior o usar otro puerto:
docker build -t derby:m07 .
docker run --rm --name derby-m03 -p 3200:3000 \
  -v derby_photos:/var/lib/derby/photos \
  --env-file .env \
  -e DATABASE_URL=postgres://derby_runtime:local_only@host.docker.internal:5432/derby derby:m07
curl --fail http://localhost:3200/health/live
curl --fail http://localhost:3200/health/ready
curl --fail http://localhost:3200/admin
curl --fail http://localhost:3200/tv
```

Imagen multi-stage, runtime no root, solo dependencias de producción y assets.
Migraciones se ejecutan con tooling del checkout en un entorno controlado, no al
arrancar cada réplica. SIGINT/SIGTERM cierran Fastify y pool. El fallback HTML se
limita a las rutas web actuales; `/api`, `/health` y assets inexistentes dan 404.

## Deployment y CI

`render.yaml` es orientativo y no acredita la configuración del despliegue existente.
Describe un Web Service Docker y PostgreSQL privado, misma región (Oregon candidata),
sin autodeploy. Verificar planes, capacidades y límites reales antes de modificar
recursos; los precios reportados no determinan CPU/RAM. Esta entrega no autoriza
cambios de gasto ni deployment. Configurar DATABASE_URL con rol runtime
sobre conexión privada, jamás con el propietario entregado por el proveedor.

Para un nuevo entorno, tras autorización: crear recursos y roles con secrets del proveedor, aplicar
migraciones una vez con migrador, provisionar grants, desplegar imagen y verificar
HTTPS, `/health/live`, `/health/ready`, `/admin`, `/tv`, recargas y assets; confirmar
404 JSON para `/api/missing` y `/health/missing`, ausencia de Swagger en producción,
logs sin secretos y latencia desde un dispositivo real. No considerar cloud
validado hasta registrar evidencia.

CI en PR/push main instala frozen lockfile, lint/formato/tipos/unit, construye,
prueba migraciones en PG real vacío, integración, Chromium y build/arranque Docker.
Ejecución remota requiere publicar rama/PR; no se ha realizado desde este checkout.

## Estructura y documentación

`apps/server`: Fastify/auth/ediciones/DB/migraciones. `apps/web`: administración,
torneo, fotos de perfil, cliente HTTP/queries/SSE. `packages/contracts`: Zod compartido.
`packages/domain`: generador puro de bracket. `tests`: unit/integration/e2e.
`scripts`: migrador y permisos.
`docs/specifications`: snapshots fieles de Notion con origen, fecha y versión.
`AGENTS.md`: reglas de trabajo e invariantes para próximos milestones.
`docs/runbooks/m01-report.md`: evidencia y pendientes de esta entrega.

## Troubleshooting

- Docker no conecta: iniciar Docker Desktop y esperar `docker info`.
- Puerto ocupado: ajustar Compose y URL correspondiente; no matar procesos ajenos.
- Ready 503: comprobar URL, rol runtime, grants y `docker compose ps`.
- Servidor pide migraciones pendientes: ejecutar `pnpm db:migrate` con el rol
  migrador configurado y reiniciar; no resetear la base. M07 requiere
  `broadcast_state.presentation_mode` y el control de audio requiere la migración 0007.
- Controles bloqueados tras una respuesta incierta: usar «Consultar comprobante»
  o «Reintentar misma intención», también disponibles dentro del diálogo activo.
  No borrar la intención guardada ni generar otra para la misma operación.
  [Diagnóstico y verificación](docs/runbooks/m07-admin-continuity-fix.md).
- Error de migración: usar MIGRATION_DATABASE_URL, revisar SQL y permisos; no resetear datos útiles.
- SPA sin assets: ejecutar `pnpm build` antes de start/integración.
- E2E sin navegador: `pnpm exec playwright install chromium`.
- No editar lockfile manualmente; usar la versión pnpm fijada.
- Admin abre sin pedir credenciales: una sesión válida se conserva en este navegador
  hasta cerrar, revocar o expirar. Un navegador sin sesión debe mostrar el login.
- Logout/login rechaza la dirección: comprobar que protocolo, host y puerto de la
  barra del navegador coincidan exactamente con APP_ORIGIN. Para acceso directo
  a Vite desde este equipo puede ser `http://localhost:5173`. Si ya usas una IP
  por HTTPS, conserva ese origen y abre el proxy HTTPS, no localhost. Véase
  [acceso local por LAN](docs/runbooks/local-lan-access.md). Reiniciar el backend tras
  cambiar `.env`; no quitar CSRF ni atributos Secure/HttpOnly de la cookie.
  Las lecturas pueden seguir funcionando con una sesión previa aunque se rechacen
  las escrituras. El error ofrece «Reconsultar sesión» para verificar el estado.

## M02 — Acceso y cuentas

Implementación y verificación local en `docs/runbooks/m02-report.md`.
Configurar APP_ORIGIN exacto, AUTH_HMAC_KEY y AUTH_PEPPER independientes (mínimo
32 caracteres cada uno), FAMILY_ACCESS_KEY (mínimo 16). Generarlos con un gestor
de secretos o `openssl rand -base64 32`, uno por variable; conservarlos fuera del
repositorio. Cambiar HMAC o pepper impide verificar credenciales existentes.
Producción exige APP_ORIGIN HTTPS. Fastify no confía en forwarded headers; el
proxy TLS debe conservar Origin. El acceso HTTP remoto no es compatible.

Para desarrollo solo en este equipo se puede usar `http://localhost:5173`
con APP_ORIGIN coincidente y el proxy Vite. Chromium trata
localhost como contexto confiable y admite cookies Secure; la cookie conserva
siempre `__Host-`, Secure, HttpOnly, SameSite=Strict y Path=/. Verificar el navegador
real del dispositivo; para acceso por LAN usar un proxy HTTPS con certificado
confiable y APP_ORIGIN correspondiente, sin quitar Secure.

Tras migraciones y grants, ejecutar deliberadamente `pnpm auth:bootstrap-admin`
en una terminal privada interactiva con DATABASE_URL runtime y configuración auth.
Nombre vacío crea admin sin participante; nombre presente crea ambas identidades
atómicamente. Un advisory lock evita bootstrap concurrente duplicado. Las
credenciales se muestran solo después de commit; no guardar la salida en logs.
No hay bootstrap automático ni endpoint público.

Segundo administrador: `pnpm auth:promote-admin` promueve una cuenta participante
existente, previa autenticación del admin actual y confirmación del objetivo en
terminal privada. Conserva identidad, inscripción y datos del juego; reemplaza el
PIN por una credencial fuerte y revoca las sesiones del objetivo en la misma
transacción que el rol y la auditoría. No crea otra identidad. El rol admin es
global para todas las ediciones. Instrucciones de entorno, recuperación y límites
en [segundo administrador](docs/runbooks/second-admin.md). No usar bootstrap para
esta operación. Este comando no se ejecuta automáticamente ni durante deployment.

Rotación familiar: detener el único proceso servidor y confirmar que no quedan
instancias atendiendo; generar una nueva FAMILY_ACCESS_KEY en configuración segura;
revocar las sesiones familiares con el comando de mantenimiento descrito en el
reporte; confirmar commit antes de arrancar con la nueva clave. No hay endpoint
ni seed de edición. M03 permite crearla desde la consola autorizada.

Mantenimiento familiar: `pnpm auth:revoke-family --server-stopped` después de
parar todas las instancias. Si el script informa resultado no confirmado, mantener
el acceso detenido y verificar en PostgreSQL antes de reiniciar.

E2E ahora migra y reinicializa los schemas de una base descartable `*_test`, con
cuenta y edición ficticias. Usa TEST_DATABASE_URL o el PostgreSQL de pruebas de
Compose en puerto 5433. No ejecutar E2E e integración simultáneamente sobre la
misma base. Las credenciales de fixture son exclusivamente para pruebas locales.

Conciliación: ante respuesta perdida, las escrituras quedan bloqueadas. Alta:
«Conciliar operación» consulta el código exacto conservado solo en memoria y
permite verificar identidad antes de la entrega privada. Un 404 no demuestra
rechazo; se puede reconsultar o repetir explícitamente con el mismo código, cuya
unicidad impide crear dos cuentas. Reset: el directorio no demuestra que cambió
el PIN. Tras reconsultar, confirmar deliberadamente otro reset genera credenciales
nuevas y solo las entrega tras respuesta confirmada; también se puede finalizar
sin repetir, descartando los secretos anteriores. No se recupera texto plano.
Si se pierde la pantalla, revisar el directorio antes de crear otra identidad.

El cliente limita las peticiones normales a 15 s y las subidas de música a 5 min,
rechaza destinos externos y redirects y no reintenta mutaciones. La vista privada
se limpia al perder/cambiar sesión.
El perfil utiliza una foto opcional por participante o sus iniciales. Véase
[operación de fotos](docs/runbooks/participant-photos.md) para migración y volumen persistente.

`TEST_DATABASE_URL=... pnpm test:integration`, `pnpm test:e2e` y
`TEST_DATABASE_URL=... pnpm test:docker` **reinicializan datos de prueba**: ejecutar
en secuencia y exclusivamente sobre bases descartables `*_test`. Integración
incluye pruebas de terminal con Python 3 (stdlib pty, macOS/Linux). Docker requiere
haber ejecutado `docker build -t derby:m07 .`; el smoke crea un rol efímero
restringido, prueba auth y torneo/inicio/recibos por HTTP y retira rol/contenedor
al terminar.
Nunca usar estas credenciales ficticias en una base real. CI incorpora el smoke;
la ejecución remota requiere publicar la rama, lo cual no se hizo desde este chat.

Para usar la aplicación localmente: configurar secretos en .env, migrar/grants
según bootstrap, construir, ejecutar `pnpm auth:bootstrap-admin` en terminal
privada y `pnpm dev`; abrir http://localhost:5173/admin. No ejecutar bootstrap
otra vez si ya existe admin. Entregar credenciales en privado. Family requiere
una edición existente, que se crea desde /admin en M03.
No desplegar ni iniciar el siguiente milestone sin su autorización.

## M03 — Preparar e iniciar un torneo

La consola separa **Ediciones** y **Participantes y cuentas** (globales) de
**Resumen**, **Datos**, **Inscripciones** y **Sorteo e inicio** de la edición
seleccionada. La barra lateral de escritorio se convierte en un menú compacto en
móvil; el nombre y estado de la edición y el cierre de sesión permanecen en el shell.

Las vistas y los paneles conservan enlaces y recargas con parámetros de `/admin`:
`?view=editions`, `?view=people&edition=<id>&person=<id>&tab=access` y
`?view=roster&edition=<id>&enrollment=<id>`; `?edition=<id>` abre Resumen.
Nueva edición y nueva persona tienen flujos propios; el roster solo edita modalidad
y Elo, y Retirar requiere confirmación. El bracket móvil se consulta por ronda.
Los paneles bloquean la salida durante operaciones pendientes/desconocidas y ofrecen
la conciliación existente sin descartar la intención. Evidencia y límites de la
refinación en [reporte UI M03](docs/runbooks/m03-admin-ui-report.md).

Con sesión admin en `/admin`: crear edición con año único y título; preparar las
cuentas en el directorio M02; añadir identidades al roster y elegir modalidades.
Ambas desmarcadas significan espectador. Los nuevos corredores empiezan en 1500;
se puede asignar rating 1200..1800 (sugerido 1300–1700) explícitamente antes de iniciar. El formulario pide
solo el Elo y maneja su procedencia internamente; no pide IDs históricos. Un Elo
existente sin cambios conserva su fuente validada; un valor modificado se registra
como asignación del organizador. La API conserva la validación de fuentes históricas
anteriores y nunca fabrica historia. Elo se envía como string con 12 decimales.
Las fotos son opcionales y comparten fallback de iniciales.

Generar bracket con al menos dos corredores, revisar byes y slots «Ganador de Cx»,
reordenar dentro de ronda, confirmar bracket y confirmar explícitamente el inicio.
Cambios competitivos del roster invalidan sorteo/confirmación. Retirar inscripción
requiere estado borrador; no se borra historia. Inicio congela roster/modalidad/rating,
crea exactamente 1000 DC por pronosticador con ledger, ranking inicial y bienvenida,
y admite una sola edición en curso (incluida una pausada). No abre pronósticos.
No hay wallets acreditados durante preparación.

Participantes en `/` ven sus ediciones autorizadas, bracket, estado/ranking básico
y sus cosméticos. Familia solo accede a su edición y lectura; la TV avanzada es M07.
Los snapshots no exponen saldos desglosados, apuestas o ledger ajenos. SSE publica
versiones después del commit; heartbeat de 15 s revalida sesión, sin reservar PG.
La UI reconsulta al recibir eventos, recuperar conexión o volver al foreground.

Los comandos de edición usan `Idempotency-Key` UUID v4 y versiones decimales string;
DELETE roster usa `If-Match: "<versión>"` sin body. Ante resultado desconocido,
consultar el comprobante; un 404 no demuestra fracaso. Repetir únicamente la misma
intención con su UUID/payload original. La UI conserva esa intención no secreta en
sessionStorage por actor/edición y la recupera tras refresh; no almacena credenciales
ni snapshots privados. Un recibo antiguo confirma esa operación, no el estado actual.
Ver [reporte M03](docs/runbooks/m03-report.md) para evidencia, límites y handoff M04.

### Perfil e inscripción en administración

En «Participantes y cuentas», seleccionar una identidad en la lista completa y usar
«Guardar perfil» para nombre y apodo; la foto tiene acciones independientes. Antes del inicio, si ya está inscrita
en la edición seleccionada, se guardan el perfil permanente y el de esa edición
atómicamente. No es necesario retirar/reinscribir ni regenerar el bracket por cosméticos.
«Editar inscripción» contiene únicamente modalidades y Elo inicial.

Sin inscripción, el guardado cambia los defaults para futuras altas. Si la edición ya
inició, el panel lo indica y el editor administrativo solo cambia defaults permanentes;
la edición iniciada y la historia congelada se conservan. No se sincronizan otros años
ni se corrigen automáticamente divergencias anteriores al nuevo guardado explícito.

Se retiraron los buscadores rutinarios. La recuperación de un alta con respuesta
perdida sigue consultando el código exacto internamente desde «Conciliar operación».
Ante resultado desconocido de un perfil inscrito, usar «Consultar comprobante» y
reintentar únicamente la misma intención UUID; el recibo nunca sustituye el estado actual.
Decisión aprobada: [M03-DR-001](docs/decisions/2026-12-16-participant-profiles.md).

Simplificación del Elo: [M03-DR-002](docs/decisions/2026-12-16-enrollment-rating-controls.md).
Los campos de procedencia se retiraron de la UI; sus datos y validaciones permanecen
en el backend. Cambiar únicamente la elegibilidad no descarta una fuente histórica
válida; cambiar explícitamente el Elo lo registra como una nueva asignación manual.

## Modelo Elo vigente

Para nuevas ediciones, reglas 1.1: rango 1200–1800, default 1500, escala 1000,
K=32 y cuotas base máximas 5.00x. Los poderes multiplican la ganancia neta sin
limitar el retorno. [Reglas, compatibilidad y migración](docs/decisions/2026-12-21-elo-base-odds.md).
Las notas de implementación M01–M07 y snapshots v1.0 son históricos donde describen
el modelo anterior. No continuar una edición antigua cambiándole solo la versión.

## M04 — Economía, Elo y pronósticos

[Reporte y evidencia local](docs/runbooks/m04-report.md). En la edición iniciada,
abrir **Control de carrera**, presentar y abrir apuestas. Las estimaciones se vuelven
cuotas fijas en esa apertura. Registrar pronóstico abre el panel delegado con búsqueda
por nombre/apodo/ID o código exacto, saldo privado, selección, consentimiento y revisión.
Cerrar apuestas es irreversible; confirmar no permite editar ni cancelar.

El participante usa **Torneo / Pronosticar / Mi saldo**. Confirmar reserva DC y, si se
elige, ×2 o ×3; no cambia el patrimonio. Ante resultado desconocido, conservar la
intención y consultar su comprobante o repetirla con el mismo UUID. No hay pagos ni
mutación efectiva de Elo en M04. Las proyecciones y cuotas son estimaciones recreativas.

Ejecutar integración, E2E general, E2E M04 y Docker smoke en secuencia: cada suite
usa la misma base descartable `*_test`. `pnpm test:e2e:m04` prepara esa base igual
que la suite general. WebKit requiere HTTPS local y `E2E_ORIGIN`/`E2E_BROWSER=webkit`;
no quitar Secure ni CSRF para probarlo. El proxy/certificado de ensayo es temporal.
No se añade ningún endpoint de preview ni migración; se reutilizan las 14 tablas.

## M05 — Carrera y liquidación

[Reporte y evidencia M05](docs/runbooks/m05-report.md) y
[contratos implementados](docs/runbooks/m05-contracts.md). En Control de carrera:
cerrar apuestas → iniciar cuenta de 3 s → carrera de hasta 120 s → registrar
resultado → revisar/editar → confirmar. Confirmar liquida todo atómicamente;
no existe un pago posterior. La cuenta y el límite se derivan de timestamps
persistidos y no se reinician al recargar. El reloj nunca elige al ganador.
Repetir conserva cuotas, reservas y poderes con apuestas cerradas.

Retiro antes de apertura o después de cierre: motivo requerido, avance del oponente,
reembolso y liberación de poderes, sin cambio de Elo. Sin apertura no hay momios
ficticios. El participante distingue provisional, ganado, perdido, reembolsado y
sin pronóstico; los saldos solo cambian al confirmar en el servidor.

`pnpm test:e2e:m05` prepara la misma base dedicada `*_test`: ejecutar en secuencia
con integración, E2E general/M04 y Docker. Para WebKit:
`E2E_ORIGIN=https://localhost:3443 E2E_BROWSER=webkit pnpm test:e2e:m05`, usando el
proxy HTTPS temporal descrito en el reporte, sin debilitar cookies u Origin.
Docker M05: `docker build -t derby:m07 .` y `TEST_DATABASE_URL=... pnpm test:docker`.
Recuperación y cierre están implementados en M06; consulta la sección siguiente.

## M06 — Recuperación, clasificación y campeonatos

[Contratos y procedimiento](docs/runbooks/m06-contracts.md),
[verificación y límites](docs/runbooks/m06-report.md),
[capturas Chromium](docs/evidence/m06/chromium/) y
[WebKit](docs/evidence/m06/webkit/).

En **Recuperación y cierre**: pausar con motivo; anular sin ganador con motivo y
confirmación; reprogramar el mismo duelo con apuestas cerradas y reanudar antes
del siguiente intento, o resolver un retiro válido. La pausa conserva el plazo
físico original. Una apuesta reembolsada no se reemplaza en el mismo duelo.

**Revertir último resultado** compensa su revisión exacta y devuelve a revisión
provisional para corregir y confirmar con M05. Solo hasta la siguiente apertura,
anulación oficial, resolución administrativa o cierre. No elimina historia.

**Ver conciliación** es de solo lectura. Un fallo se investiga sin reparar saldos.
**Exportar datos** descarga JSON lógico sanitizado; no sustituye pg_dump. El cierre
revalida final, duelos, cero reservas e integridad bajo lock y congela perfiles,
ratings, clasificación y ambos títulos. Un timeout conserva la intención y su UUID:
consultar comprobante o repetir exactamente la misma intención; 404 no prueba fallo.

Participantes: pausa/devolución confirmada, saldo propio, **Clasificación** y
**Perfil**, navegación inferior en móvil. Clasificación reúne la tabla y, únicamente
con estado oficial `completed`, ambos campeonatos encima de ella. Perfil contiene el
editor existente por edición; Torneo conserva el bracket y participantes sin edición
de perfil. Las pestañas siguen usando estado local; la edición conserva su parámetro
de URL y la actualización en vivo usa la sincronización SSE existente.
[Evidencia de la clasificación móvil](docs/evidence/participant-navigation/classification-390.png).
P=D+C, posiciones compartidas, deltas
por rank y estadísticas válidas. Campeón deportivo independiente del financiero;
este último admite empate o ausencia, y puede coincidir con el primero (Doble Corona).
Antes del cierre se indica provisional; después se lee el archivo definitivo.

`pnpm test:e2e:m06` y
`E2E_ORIGIN=https://localhost:3443 E2E_BROWSER=webkit pnpm test:e2e:m06`
usan la misma base descartable `*_test`: ejecutar en secuencia con las otras suites.
WebKit requiere el proxy HTTPS local de ensayo descrito en el reporte. Sin nuevas
dependencias, migraciones, tablas ni servicios. M07, cloud y restauración quedan
fuera de esta entrega.

## M07 — Experiencia en vivo y transmisión

TV familiar independiente en `/tv`, consola **Transmisión** en `/admin` y escenas
persistidas con modo Automático/Manual. Las presentaciones, omisiones y repeticiones
no cambian la competencia. SSE reconcilia versiones de estado y escena; recibos y
último estado legible conservan la continuidad ante cortes.

Documentación técnica y evidencia:
[contratos](docs/runbooks/m07-contracts.md),
[operación local de TV y HTTPS](docs/runbooks/m07-tv-setup.md),
[reporte y handoff M08/M09](docs/runbooks/m07-report.md).
`pnpm test:e2e:m07` ejecuta los escenarios de las cuatro sesiones y fixtures visuales.
La migración 0002 añade únicamente el modo de presentación a `broadcast_state`;
aplicarla con el migrador antes de usar el runtime actualizado.

La selección, reproducción, pausa y volumen de música de TV se controlan desde
**Transmisión**. En TV permanece solo **Pantalla completa**. Aplicar las
migraciones 0005–0007 y actualizar grants; [operación y contratos de audio](docs/runbooks/tv-audio.md).

**Iniciar cuenta regresiva** en Control de carrera reproduce el sonido de salida
proporcionado por el organizador en el dispositivo del admin, desde el mismo clic.
[Funcionamiento, tiempos y verificación](docs/runbooks/race-countdown-audio.md).
