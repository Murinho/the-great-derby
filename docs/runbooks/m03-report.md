# M03 — Edition & Tournament Management

Nota histórica: el rango y modelo Elo descritos aquí fueron sustituidos para nuevos
cálculos por la [decisión Elo 1.1](../decisions/2026-12-21-elo-base-odds.md).

Fecha: 2026-12-16. **M03 implementado y validado localmente:** las 15 rutas, sin M04+.
Rama `feat/m03-tournament`, creada desde `main` actualizado en `9f2a23a`
(PR #2 fusionado). El checkout estaba limpio; no se descartaron cambios.
Entrega sin commit/push/merge ni despliegue. Fuentes Notion solo consultadas.

## Fuentes y decisiones de implementación

Se leyeron AGENTS.md, README y reporte M02; M03 recuperado de Notion junto con
BR 01/05/07/08/11/13/17 y arquitectura de concurrencia que no estaban exportados.
Se incorporaron copias fechadas en docs/specifications. Contratos 06.1–06.4,
esquema 05.1, invariantes 05.3, transacciones 05.4, historia 05.5, DBR 05.6,
BR de personajes/roles, AC y referencia visual administrativa guían esta entrega.
M03 delimita alcance; las reglas de negocio conservan precedencia.

No hay cambios de reglas, columnas, migraciones, grants ni infraestructura.
La única dependencia agregada es el workspace existente `@derby/domain` al servidor;
lockfile actualizado por pnpm. El build ahora compila dominio antes del servidor.

- Creación: año positivo SMALLINT único, título, reglas v1.0 fijas. PATCH solo título.
- Modalidades independientes, incluidos espectadores. Corredor requiere Elo fijo
  de 12 decimales y rango 100..4000; `new_default` exige 1500 y ningún origen.
  `custom` es asignación explícita del organizador. Orígenes históricos requieren
  una edición completada anterior con el mismo participante y rating final;
  `carried_forward` exige igualdad exacta, `historical_manual` es validación manual
  del organizador sobre esa fuente. No se importó historia familiar ni se inventaron ratings.
- Cambiar elegibilidad/rating/origen, añadir o retirar invalida bracket y confirmación;
  nombres/personajes y título no cambian la topología. DELETE requiere draft y
  If-Match decimal canónico entre comillas. Las demás precondiciones usan strings/BigInt.
- Confirmar lleva draft a prepared; inicio exige bracket válido confirmado, config
  normativa y ausencia de inicialización previa. Roster, rating y modalidades
  competitivas quedan congelados. Perfil propio sigue cosmético, salvo pausa/cierre;
  no reescribe snapshots históricos ni defaults permanentes.

## Implementación

`packages/contracts/tournament`: inputs strict, DTO allowlist, recibos, versiones,
header If-Match, evento SSE y catálogo reutilizado. OpenAPI documenta las 15 rutas,
seguridad cookie, media type SSE y sus tres payloads. Total con M01/M02: 28 métodos,
26 paths. No hay endpoints adicionales.

`packages/domain`: Fisher–Yates con enteros uniformes inyectados, producción usa
crypto.randomInt. El generador recibe solo IDs: no puede usar Elo. Se distribuyen
uniformemente participantes y posiciones de byes; nunca se crea una fila bye.
Hay N−1 duelos, slots directos o referencias al ganador upstream, rondas/posiciones/
orden persistidos y un final. Se comprueba topología persistida al confirmar/iniciar.
El límite técnico de coordenadas deriva de SMALLINT; N=2..64 se verifica exhaustivamente
por tamaño con múltiples semillas. No se fija un límite de negocio de 64 personas.

Comandos READ COMMITTED: autorización inicial, Edition FOR UPDATE como primera
fila bloqueada de la transacción de comando, cuenta/sesión revalidadas bajo locks,
recursos en orden determinista. Creación usa la excepción documentada: reserva UUID
antes del INSERT de año único, sin fila Edition existente. Reserva global con
ON CONFLICT seguida de lectura READ COMMITTED resuelve carreras de UUID entre scopes.

SHA-256 de JSON canónico incluye actor, owner, scope, intención, payload validado y
precondiciones. Recibo autorizado antes de guardas del estado actual; replay devuelve
status/body original sin efectos/versiones/SSE. Lookup solo actor original con permiso
actual; ajenos/desconocidos no revelan comprobante. No commit de reserva incompleta.
Efectos, audit, versiones y recibo comparten transacción. Fallos, incluido COMMIT,
revierten todo. No hay transacciones anidadas ni commits internos en helpers.

StartEdition actualiza fase, congela rating actual desde inicial, crea wallet con
1000 D/0 C y un initial_credit por canBet, leaderboard inicial con empates rango 1,
y broadcast welcome. Sin wallets ni créditos antes de start, sin crédito a espectadores/
solo corredores, sin apertura de apuestas. Índice único parcial serializa dos ediciones
activas, incluida la pausada, sin adquirir locks de otras ediciones. Reordenamiento
mantiene slots/dependencias y posiciones de duelos no elegibles; intercambios pasan por
un orden positivo libre para respetar uniques inmediatos sin colisiones temporales.

Snapshots públicos/admin usan REPEATABLE READ READ ONLY corto; autorización y todas
las proyecciones/versiones pertenecen a la misma lectura. Ranking publica patrimonio,
nunca D/C ajeno; no secretos, cuentas, ledger ni apuestas privadas en DTO público.
Datos M04+ no aplicables quedan null/vacíos: no probabilidades, odds, resultados o
estadísticas fabricados. No se añadieron read models persistentes.

SSE: una conexión por superficie, autorizado, fan-out en memoria postcommit,
heartbeat de 15 s con sesión/scope y versiones PG revalidados, terminal de revocación,
retry nativo 2 s, límite 50 streams, descarte de cliente lento y cleanup al cerrar/
apagar. Solo consultas cortas: ninguna conexión PG reservada por stream.
No replay durable ni infraestructura adicional.

UI Royal Christmas Derby en /admin y /: edición/roster, preview de byes y ganadores
upstream, confirmación, orden, inicio explícito, estado/ranking básico y cosméticos.
La selección se conserva en URL, sin caché privada persistente. Queries ligadas a
identidad; SSE/reconexión/focus invalidan, versiones se comparan con BigInt y snapshots
atrasados no reemplazan otros más recientes. Fallback de reconsulta si stream pierde
frescura. Cambio de identidad/logout limpia queries, formularios, streams e intenciones.

Pendiente/confirmado/rechazado/desconocido son estados diferentes. sessionStorage
conserva solo UUID, ruta/método, payload no secreto y precondición por actor/edición.
Tras timeout/5xx no se genera otra clave: GET operation y reintento explícito de la
misma intención/payload. Un 404 puede estar in-flight; no significa rechazo.
Recibo recuperado es histórico: provoca refetch, nunca reemplaza estado vigente.
No cola ni escrituras offline. Auth/cuentas M02 mantienen su conciliación propia.

## Evidencia de verificaciones

Registro final de ejecución local: todos los checks listados terminaron correctamente.

- Frozen install y Docker Compose saludables.
- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`.
- Unit/property: 78 pruebas, cuatro archivos; 63 tamaños de bracket, 40 semillas
  por tamaño, unicidad/DAG/byes/ganador/N−1, random source inválida, corrupción de
  topología, escala/rango Elo y canonicalización. Regresiones M02 incluidas.
- PostgreSQL real: 33 pruebas en dos archivos; suite destructiva única secuencial
  sobre la BD descartable de Compose
  terminada `_test`, conexiones independientes. Créditos/ledger exactos, freeze,
  invalidación/reorder, provenance, replay después de cambios, conflictos de
  payload/actor/recurso/scope, UUID y unique-year concurrentes, starts concurrentes,
  dos ediciones/pausa, stale, reset real M02 antes de comando bloqueado,
  fallo diferido al COMMIT sin efectos/evento/recibo, privacidad/scope/REPEATABLE READ,
  versiones mayores que Number.MAX_SAFE_INTEGER y permisos de las rutas.
- SSE HTTP real: postcommit visible, heartbeat, sesión revocada terminal, cierre
  del stream y pool devuelto al reposo. Replay no produce fan-out.
- Chromium: 11 E2E, incluyen setup→roster no potencia→generate→confirm→start,
  refresh conserva edición, vista móvil de participante/cosméticos/logout,
  lost-response con intención persistente y comprobante antiguo sin regresión,
  respuestas 403 ambiguas que conservan intención, carrera evento/snapshot atrasado,
  y regresiones M02. Viewport 390 sin overflow.
- `pnpm db:generate`: 14 tablas; sin drift ni migración nueva.
- `docker build -t derby:m03 .` y smoke con rol runtime efímero restringido:
  auth, edición/roster, bracket/start, snapshots, replay/lookup y créditos, UID1000,
  sin DDL ni modificación de ledger, SIGTERM limpio y cleanup de rol/contenedor.
- Diff revisado y `git diff --check`; sin secretos/datos familiares versionados.

Integración, E2E y smoke Docker se ejecutan en secuencia: cada uno puede destruir
schemas únicamente en la base descartable `_test`. La base de desarrollo no se
reseteó ni se sembró con participantes/créditos.

Fallos corregidos durante verificación: refine de Elo intentaba BigInt antes de
rechazar NaN; aserción SSE observaba la revalidación inicial aún en curso; selector
de edición se perdía al refrescar; conteo E2E incluía texto de reglas además de
ranking; tipos del documento OpenAPI distinguen Swagger/OpenAPI; tipos de headers
SSE requerían filtrar undefined antes de copiarlos al response nativo. Se corrigieron y
se repitieron los checks afectados. Avisos PURE de Zod/Rollup y NO_COLOR de Playwright
no bloquean los builds/tests.

## Límites y handoff a M04

No se ejecutaron CI remoto, cloud, dispositivos físicos Safari/Android/TV ni ensayo
p95 de 25 usuarios/50 streams; son gates operativos separados. M07 conserva broadcast
avanzado, resiliencia exhaustiva, ensayo de red lenta/reinicios y presentación TV.
No se afirma una validación de producción ni una prueba formal de ausencia de fallos.

M04 puede reutilizar pipeline/locks/recibos/versiones, wallet/ledger iniciales,
contratos y fan-out. Debe ampliar las proyecciones actualmente null/vacías al añadir
apuestas/odds/estado de duelo, preservando allowlists, historial y privacidad; no
puede publicar probabilidades inventadas o cambiar perfiles de duelos congelados.
Aún no hay GET /me, apertura/apuestas funcionales, intentos, liquidación, lifecycle
de recuperación ni escenas TV avanzadas. Ninguno se inició anticipadamente.
No hay bloqueo normativo identificado para M03. Revisión humana y publicación de
rama/PR quedan fuera de esta entrega local; no se hizo merge automático.

Resultado de cierre: 78 unit/property, 33 integración PG y 11 E2E correctos;
lint/formato/tipos/build/drift/diff y Docker build/smoke correctos. Comprobaciones
críticas locales de M03 sin pendientes identificados; los gates no ejecutados están
separados arriba. Los cambios permanecen sin commit para revisión.

## Corrección local de logout — 2026-12-16

Reporte posterior: /admin abría con sesión previa y «Cerrar sesión» mostraba
resultado no confirmado. Se reprodujo en el Chrome del usuario. La página usaba
http://localhost:5173 y APP_ORIGIN estaba configurada como https://localhost:5173.
POST logout devolvía 403 CSRF_REJECTED; GET seguía autorizando la sesión persistente.
No se encontró un acceso anónimo al directorio/admin: las pruebas sin cookie
confirman login y API 401. La persistencia de la sesión válida era esperada.

Se cambió únicamente APP_ORIGIN en .env local ignorado para coincidir exactamente
con la URL HTTP usada y se recargó el proceso backend mediante el watcher existente.
No se cambiaron claves, credenciales, cuentas ni datos de desarrollo; no se quitaron
CSRF, HTTPS de producción ni atributos de cookie. Logout se ejecutó desde el botón
en la pestaña real; apareció login y se mantuvo después de recargar /admin.

UI: indicación de sesión activa; mensaje específico para origen rechazado en login/
logout; botón «Reconsultar sesión» visible tras error; limpiar mensaje anterior al
reintentar; una respuesta 401 de logout no muestra un fallo engañoso cuando la sesión
ya no es válida. La reconsulta resuelve respuesta perdida tras logout confirmado en PG.

Regresión PG: origen HTTP contra configuración HTTPS se rechaza sin revocar sesión;
logout desde origen autorizado devuelve 204 y revoca. Tres nuevos E2E cubren acceso
anónimo, login persistente/refresh, rechazo CSRF/reconsulta/reintento, logout/refresh,
respuesta perdida después de commit y logout de sesión ya revocada.

Verificación de esta corrección: lint, formato, tipos, build, 78 unit/property,
33 integración PG y 14 E2E correctos; diff check correcto. Suites destructivas en
secuencia y solo en la base descartable *_test. Docker no se reejecutó para esta
corrección de UI/configuración local; su evidencia anterior se conserva arriba.

También se corrigió la guía de comandos: se verificó con una variable ficticia
que node --env-file con --run no propaga ese archivo al script en este entorno.
La primera invocación de integración se detuvo por la guarda de TEST_DATABASE_URL;
se repitió con pnpm y variable explícita de la base descartable. No hubo reset de
desarrollo. README documenta el comando fiable y el diagnóstico HTTP/HTTPS.

## Simplificación de perfiles aprobada — 2026-12-16

El organizador aprobó explícitamente la recomendación tras probar ambos editores.
Decisión vigente: [M03-DR-001](../decisions/2026-12-16-participant-profiles.md).
Esta sección sustituye la descripción anterior del alcance de los patches cosméticos
administrativos pre-start; las fuentes Notion y sus snapshots no se editaron.

- Un solo editor visible de nombre/apodo/personaje en «Participantes y cuentas».
  Cuando ya está inscrito en la edición seleccionada y no inició, Guardar perfil
  usa el PATCH roster existente para actualizar defaults y EditionParticipant juntos.
  Sin inscripción, o con edición iniciada, el panel explica el alcance global para
  futuras inscripciones. No hay backfill ni propagación a otros años.
- Editar inscripción contiene solo modalidades y rating/procedencia. Eliminar los
  buscadores rutinarios no elimina el endpoint lookup ni su recuperación de altas
  ambiguas. La lista completa conserva identificación por ID y controles de cuenta.
- Helper explícito participants/profile recibe tx y es compartido con AuthService;
  no agrega repositorios genéricos, commits internos, endpoints o tablas. El comando
  conserva Edition → cuenta/sesión → Participant → roster, autorización/replay antes
  de guardas, fingerprint, versión, audit/receipt atómicos y SSE postcommit.
- Un controlador de comandos por edición se comparte entre torneo y perfil; creación
  de edición tiene su controlador estable separado. Snapshot admin y directorio usan
  queries compartidas y un solo SSE por superficie. Tras eventos/commit se reconsultan
  también los defaults, sin insertar el recibo histórico como estado actual.
- Los errores de validación, versión, autorización y COMMIT no dejan una sola copia
  guardada. Replays no resincronizan defaults más nuevos. Roster/rating/ledger/start,
  otras ediciones, archivos finales y perfiles congelados de match se conservan.

Verificación de esta ampliación: 78 unit/property, 38 integración PostgreSQL real y
16 E2E Chromium correctos. Nuevos casos PG cubren sincronización/alcance, rollback de
ambas copias por validación y COMMIT, replay histórico, cambios solo de inscripción,
post-start, reset vs comando y concurrencia de perfil/start y entre ediciones.
Los E2E nuevos comprueban persistencia antes del sorteo, una escritura HTTP por save,
selección bloqueada mientras está pendiente, edición de inscripción sin cosméticos,
ausencia de buscadores, viewport390 sin overflow y recuperación UUID tras refresh
sin sobreescribir un perfil posterior. Las regresiones de auth/lookup siguen verdes.

Build, lint, format:check, typecheck, db:generate (14 tablas, sin drift), diff check y
Docker build correctos. El smoke Docker amplía la comprobación con perfil atómico,
replay y lectura de defaults/roster bajo el runtime restringido. Suites destructivas
siempre secuenciales y solo sobre *_test. Se revisaron los cambios y se preservó el
trabajo anterior; sin dependencias nuevas, migraciones, grants, datos de desarrollo,
Notion, push, merge ni despliegue.

Incidencias de prueba resueltas: el E2E previo intentaba reseleccionar una edición
que ahora está correctamente bloqueada por una intención desconocida; se verifica
la selección restaurada en vez de intentar modificarla antes de conciliar. Un
selector nuevo exacto incluía los textos de options en el label; se corrigió el
locator. Las suites afectadas se reejecutaron completas.

## Simplificación de campos de procedencia del Elo — 2026-12-16

Solicitud explícita del organizador: retirar «Origen del rating» e «ID de edición
histórica validada (sólo histórico)» del formulario. Decisión vigente complementaria:
[M03-DR-002](../decisions/2026-12-16-enrollment-rating-controls.md).

Se retiraron ambos controles de alta y edición de inscripción. El formulario conserva
modalidades y Elo inicial. Una función pura pequeña, lib/enrollment-rating.ts, construye
el payload: 1500 sin rating previo usa new_default; un valor manual distinto, o un cambio
explícito del valor existente, usa custom sin referencia histórica. Cuando el Elo no
cambia, se preserva la fuente validada existente y su edición origen, incluso si solo
se cambia canBet. Para no corredores los tres campos son null y Elo puede estar vacío.
Se conserva precisión con strings y el schema InitialRating compartido, sin Number,
redondeo ni formatos científicos. La intención UUID conserva el payload original al
repetir después de un resultado desconocido.

No se cambiaron contratos ni servicios backend, schema, referencias históricas
persistidas, reglas de freeze, versiones, idempotencia o generación/invalidez del
bracket. Los metadatos quedan internos; la API conserva la validación de historia
proporcionada por fuentes válidas. No hay importación ni invención automática de ratings.

Verificación: 83 unit/property en cinco archivos (cinco casos nuevos sobre derivación,
conservación de fuentes históricas/manuales, override, no corredor y precisión/rango),
38 integración PG y 17 E2E correctos. El nuevo E2E verifica controles ausentes, default
1500, rechazo de 99 sin inscripción, alta manual 1750.25, cambio solo de elegibilidad,
override a 1500 conservando semántica manual, conversión a espectador con Elo vacío y
refresh. Las suites destructivas se ejecutaron secuencialmente sobre *_test.
Build, lint, format:check, typecheck, diff check y Docker build/smoke correctos.
Sin dependencias nuevas, migraciones, cambios a datos de desarrollo, Notion o despliegue.
