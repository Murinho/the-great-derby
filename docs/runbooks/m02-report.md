# M02 — Authentication & Account Management

Fecha: 2026-12-15. **Implementación M02 completada y validada localmente.**
CI remoto, ensayo en dispositivos físicos y gate cloud permanecen separados;
no se afirma validación de producción ni de los próximos milestones.

## 1. Git, alcance y fuentes

Rama `feat/m02-auth-accounts-continued`, HEAD base `1917557`. Se preservaron los
cambios sin commit de la continuación anterior. Todo el trabajo de continuación
sigue sin commit; no se hizo push, merge, reset, revert ni cambio de main.

Se reutilizaron snapshots normativos M02, BR de roles/cuentas, datos 05.1,
API 06.1/06.2/06.4/06.5 y referencias UX. Sin cambios a Notion, reglas aprobadas,
14 tablas, migraciones, grants runtime originales ni lockfile. No economía,
roster, edición por HTTP, Elo, apuestas, SSE, cuentas reales o infraestructura.

## 2. Arquitectura e implementación

Monolito modular: routes → service → persistence/mappers. Contratos Zod strict en
packages/contracts/auth; web consume DTOs y jamás persistencia. Composición simple,
una instancia AuthService y un CredentialHasher compartido por todas las rutas.

- Códigos de diez caracteres con HMAC-SHA256 indexado. PIN string de seis dígitos;
  admin aleatorio >=20 caracteres y clave familiar >=16. Web Crypto sin sesgo
  en formularios; bootstrap usa node:crypto. Nunca recuperación de texto plano.
- Argon2id asíncrono nativo, 19456 KiB/t2/p1, salts independientes de 16 bytes,
  pepper y HMAC independientes fuera de BD. La clave familiar se deriva al iniciar.
  Cuatro hashes como máximo; exceso rechazado con 429/Retry-After sin cola.
- Token opaco de 32 bytes Base64URL; solo SHA-256 en PG. Cookie
  __Host-derby_session, Secure, HttpOnly, SameSite=Strict, Path=/, sin Domain.
  Player siete días; admin y familia 24h, expiración absoluta.
- Sesiones independientes por dispositivo, logout de una sola, revocación global,
  reset con incremento de versión y revocación atómicos. Disable invalida sesiones;
  re-enable no las restaura. Estado PG persiste entre reinicios.
- Family viewer solo edición ligada, sin accountId/credentialVersion personal.
  Primitiva authorizeInEditionLocked comprueba scope, modalidad read/participant/
  admin y pertenencia; el caller futuro toma Edition primero. No rutas M03.
- READ COMMITTED explícito. Hashes fuera de transacciones. Cuentas bloqueadas en
  ID ascendente y luego sesión; revalidación de disponibilidad/versión/rol antes
  de efectos y de emitir sesión. Auth global no adquiere locks Edition después.
- Creación participante/cuenta atómica; nombres duplicados admitidos. Perfil
  permanente no modifica snapshots históricos. Mappers allowlist, directorio y
  lookup exacto sin secretos; auditoría transaccional de acciones administrativas.
- Cinco fallos/identidad → backoff 60s hasta 900s; IP120/5min; buckets desconocidos
  y familiares independientes, acotados y expirables. Verificación dummy para
  desconocidos y respuestas genéricas sin enumeración de cuentas.

## 3. Rutas y permisos

| Método | Ruta                                             | Éxito | Permiso                            |
| ------ | ------------------------------------------------ | ----- | ---------------------------------- |
| POST   | /api/auth/login                                  | 200   | Credencial personal                |
| POST   | /api/auth/family-login                           | 200   | Clave familiar + edición existente |
| GET    | /api/auth/session                                | 200   | Sesión vigente                     |
| POST   | /api/auth/logout                                 | 204   | Sesión propia                      |
| GET    | /api/admin/participants                          | 200   | Admin                              |
| POST   | /api/admin/participants                          | 201   | Admin                              |
| PATCH  | /api/admin/participants/:participantId           | 200   | Admin                              |
| PATCH  | /api/admin/accounts/:accountId                   | 200   | Admin; solo disponibilidad         |
| POST   | /api/admin/accounts/:accountId/reset-credentials | 200   | Admin                              |
| POST   | /api/admin/accounts/:accountId/revoke-sessions   | 200   | Admin                              |
| POST   | /api/admin/participants/lookup                   | 200   | Admin; código exacto en body       |

Se conservan GET /health/live y GET /health/ready: 13 combinaciones, 12 paths
únicos en OpenAPI. Swagger solo desarrollo. Schemas reales generan OpenAPI.
Sin receipts persistentes para cuentas/sesión, sin retry automático de mutaciones.

## 4. HTTP, UI y conciliación

Origin exacto configurado para login/mutaciones, JSON con body, límite8192 bytes,
trustProxy=false, no-store privado, CSP/nosniff/frame deny/no-referrer y HSTS en
producción. Errores sanitizados, JSON malformado400, exceso413, sobrecarga429 con
Retry-After; 401 privado limpia cookie. No SQL/stack/secretos en respuestas/logs.
Logging automático de requests desactivado para no registrar URLs sensibles.

Interfaces españolas /, /admin y /tv, loading/empty/pending/rejected/unknown,
guarda UX más autorización servidor, búsqueda nombre/apodo y lookup privado,
alta, edición, disponibilidad, reset con reemplazo explícito de código y revoke
confirmado. Catálogo v1 mínimo con todas las capas seleccionables, preview SVG
local y fallback. Sin fotografías ni editor avanzado. TV es bienvenida restringida.

Sesión/directorio autoritativos con TanStack Query, reconsulta reload/focus/
reconnect. Caché privada ligada a identidad, cancelada/limpiada al perder/cambiar
sesión; formularios y secretos se desmontan. HTTP typed, schemas de salida,
204, cookies same-origin, destinos externos/redirects rechazados, timeout15s.

Credenciales solo en estado/ref transitorio del componente, sin mutation/query
cache, localStorage, sessionStorage, URL, telemetría o auditoría. Entrega privada
única tras confirmación; ocultar descarta. Reset normal conserva código anterior.

Conciliación sin inventar recibos ni endpoints:

- Alta con respuesta perdida: se conserva intención en memoria y se bloquean
  nuevas escrituras. Lookup del código exacto y comparación del perfil esperado;
  operador revisa identidad antes de entregar. Refetch genérico no desbloquea.
- Lookup404 no demuestra rechazo ni ausencia de una solicitud en curso. Puede
  reconsultarse o repetirse explícitamente con el mismo código; unicidad en PG
  y rollback evitan una segunda identidad confirmada por ese reintento.
- Reset ambiguo: directorio no prueba cambio de PIN. Tras reconsultar cuenta,
  operador elige finalizar sin inferir resultado o confirmar expresamente otro
  reset con credenciales nuevas, entregadas solo tras respuesta confirmada.
- Otras escrituras ambiguas: reconsultar estado, revisar y finalizar o confirmar
  acción otra vez. Sin éxito optimista. Perder la pantalla pierde los secretos;
  revisar directorio/reset antes de crear una identidad nueva.

## 5. Operación, configuración y pasos manuales

Sin dependencias npm nuevas. Python3 stdlib/pty se usa únicamente en tests de CLI;
macOS/Linux y runner Ubuntu. Nuevos scripts auth:bootstrap-admin,
auth:revoke-family y test:docker. No schema drift ni cambio de lockfile.

Para uso local del organizador:

1. Completar .env (sin sobrescribir uno existente): APP_ORIGIN exacto, normalmente
   http://localhost:5173; AUTH_HMAC_KEY y AUTH_PEPPER distintos, >=32 caracteres;
   FAMILY_ACCESS_KEY >=16. Generar cada secreto por separado con gestor seguro
   u openssl rand -base64 32; no versionar/copiar en chat.
2. Seguir README: frozen install, Compose, migrador y grants con roles separados,
   build. No resetear una base de desarrollo con datos útiles.
3. Ejecutar pnpm auth:bootstrap-admin deliberadamente en terminal privada TTY.
   Nombre vacío crea admin sin participante; otro nombre crea identidad y cuenta
   en una tx. Confirmar CREAR; advisory lock evita duplicados concurrentes.
   Credenciales se muestran solo después de commit; entregarlas en privado.
   Si ya existe admin, no repetir bootstrap.
4. pnpm dev y abrir /admin en localhost:5173. Crear una cuenta ficticia para
   revisión manual; comprobar móvil real si se usará en el evento.

Chromium localhost admite Secure sin degradar cookie; probado en E2E. Para LAN/
otros navegadores usar HTTPS con certificado confiable y APP_ORIGIN exacto.
Producción exige origin HTTPS. No confiar en X-Forwarded-For arbitrario; la
configuración actual no confía en proxies. Ensayo físico Safari/Android/TV queda
para el gate de dispositivos y ensayo operativo; no se afirma ejecutado aquí.

Rotación familiar: detener todas las instancias y comprobar que no atienden;
generar nueva FAMILY_ACCESS_KEY en configuración segura; ejecutar
pnpm auth:revoke-family --server-stopped; confirmar éxito/commit antes de reabrir
con nueva clave. Si resultado incierto, mantener acceso detenido y verificar.
Flag es declaración del operador, no detector remoto de procesos. La clave
anterior falla; sesiones previas permanecen revocadas tras reinicio. Hasta M03,
acceso familiar solo ensayado con edición ficticia de tests, sin seed productivo.

## 6. Verificaciones efectivamente ejecutadas

- pnpm install --frozen-lockfile: correcto.
- pnpm lint / pnpm format:check / pnpm typecheck: correctos.
- pnpm test: 13 pruebas, tres archivos. Incluye formatos/HMAC/PHC/salts/pepper,
  ceros iniciales, capacidad y liberación tras fallo nativo síncrono/asíncrono,
  contratos/catálogo, ventanas/backoff y cliente HTTP strict/same-origin/204/
  no-retry/limpieza por401.
- pnpm build: correcto. Avisos no bloqueantes PURE de Zod/Rollup.
- TEST_DATABASE_URL dedicada .../derby_test pnpm test:integration: 20 pruebas.
  Migraciones/constraints/grants M01 preservados, creación/rollback/nombres
  duplicados/admin con y sin identidad; lifecycle/multidispositivo/expiración/
  reinicio/perfiles históricos; lookup, familia/scope, siete guardas admin para
  player y familia; HTTP/Origin/cookie/payload/privacidad y logs capturados.
- PG real con conexiones independientes: login vs versión obsoleta; reset,
  revoke y disable del actor ordenados antes de comando admin; dos admins
  revocándose. Sin mocks para garantías transaccionales.
- Bootstrap concurrente con/sin participante: un único ganador. Fallo diferido
  al COMMIT: no identidad/cuenta/auditoría ni credenciales devueltas. Scripts
  reales ensayados con pseudo-terminal privada y rechazo no-TTY sin stack.
- IP120/NAT, backoff desconocido/familiar y máximo global de cuatro en login,
  familia, create y reset. Test de capacidad retiene callbacks de Argon nativo
  real para observar ocupación, sin simular derivaciones o base de datos.
- pnpm test:e2e: nueve pruebas Chromium, shells/regresiones, admin create/edit/
  reset/revoke, player móvil login/reload/logout/denegación, familia, respuesta
  perdida después de commit, alta sin commit/repetición explícita y catálogo
  completo/teclado/viewport390 sin overflow. Secretos ausentes de storage y UI
  privada ausente tras logout/cambio de identidad.
- pnpm db:generate: sin cambios; 14 tablas, migraciones intactas.
- docker build -t derby:m02 . y TEST_DATABASE_URL dedicada pnpm test:docker:
  correctos. Login personal/familiar, alta, reset y revocación, permisos, cookie,
  health/SPAs/404/docs con rol runtime restringido; UID1000; sin DDL ni modificar
  ledger; SIGTERM limpio. Rol/contenedor efímeros retirados al finalizar.
- git diff --check: correcto, repetido al cierre.

Integración/E2E/Docker reinicializan schemas solo en *_test: ejecutar en secuencia,
jamás contra desarrollo/producción. Docker smoke requiere imagen construida y
crea/elimina un rol efímero en el cluster de prueba. Workflow CI actualizado para
el mismo smoke. CI remoto no observado porque no se publicó la rama.

Medición puntual final local de cuatro hashes: 23ms, RSS inicial14MiB, final90MiB,
maxRSS119MiB. Sin percentiles/ensayo sostenido; no benchmark cloud ni garantía de
memoria productiva. Parámetros aprobados sin cambios.

## 7. Fallos encontrados y corregidos

Se conservan como historial los fallos de tipos/imports y observación cacheada de
pg_stat_activity de la continuación previa. En esta continuación: schema optional
de body rechazaba ausencia de body en Fastify (logout/revoke400); corregido con
rechazo explícito de cualquier body en esas rutas. Selector E2E de selects usaba
texto de label con opciones; corregido usando rol combobox y nombre accesible.
Se corrigió cancelación de queries recién montadas al cambiar identidad y tamaño
mínimo del preview móvil. Se aisló el startup inválido para no imprimir stack; se añadió alias Vitest para
probar fuentes de contratos antes de build (ensayado con dist temporalmente ausente).
Requests privados pendientes se abortan al desmontar para no reintroducir caché de
un actor anterior. La fixture PTY confundía EOF con proceso aún saliendo;
ahora espera su exit acotado. Un test nuevo importaba Zod desde root sin depender
de él; corregido reutilizando contratos, sin añadir paquetes. Todas las suites
afectadas se reejecutaron después. Sin fallos conocidos abiertos de M02 local.

## 8. DoD, límites y handoff

- [x] Once rutas, permisos, schemas/OpenAPI y mappers.
- [x] Sesiones, rate limits, locks, auditoría y administración operativas.
- [x] Bootstrap/rotación segura, fixture aislado, UI y catálogo mínimo.
- [x] Conciliación de outcomes inciertos sin retries ni recibos nuevos.
- [x] Pruebas unit/PG/concurrencia/E2E y Docker auth con runtime restringido.
- [x] Build/lint/formato/tipos/drift/diff, docs y revisión de secretos.
- [ ] Revisión humana y publicación/CI remoto: no autorizados en este chat.
- [ ] Gate cloud y ensayo en dispositivos físicos: separados, sin deployment.

No hay código crítico M02 pendiente identificado. Las pruebas no equivalen a una
prueba formal de ausencia de defectos. AC-03 completo requiere representación
futura; AC-24 completo requiere sincronización/SSE posteriores. M03 no se inició.
Siguiente paso humano: revisar el diff, configurar secretos/admin propios para
uso local y autorizar publicación cuando corresponda. Siguiente implementación
solo bajo nueva instrucción y leyendo las fuentes del milestone correspondiente.

## 9. Cierre de la última revisión

Resultado final: 13 unit, 20 integración PG y nueve E2E, todos verdes. Docker de
la última revisión construido y smoke completo con rol restringido aprobado;
contenedor y rol temporal retirados. Checks de instalación congelada, lint,
formato, tipos, build, drift y diff correctos. No tareas de validación ejecutándose.
Se revisaron puntos de logging/storage, migraciones/lockfile intactos y estado Git.
Única salida con credenciales: bootstrap explícito protegido por terminal privada.
Todo permanece sin commit en feat/m02-auth-accounts-continued; no secretos reales
ni cambios a main/Notion/cloud. Pasos manuales del organizador en la sección5.
