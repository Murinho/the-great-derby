# Gran Derby Navideño 2026

Aplicación del torneo familiar de carreras físicas. Derby Coins son puntos ficticios
sin valor monetario. M01 y M02 implementados y validados localmente: acceso,
sesiones y administración de cuentas. Evidencia en docs/runbooks/m02-report.md;
validación cloud separada, aún no autorizada.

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
503 al fallar o vencer timeout. M02 añade las once rutas aprobadas de auth y
administración de cuentas; requieren configurar las variables descritas abajo.

## Variables

`.env` solo se carga desde scripts de desarrollo/arranque/migración; jamás se copia
a la imagen. `DATABASE_URL`: rol runtime restringido. `MIGRATION_DATABASE_URL`:
propietario que aplica DDL, separado del runtime. `TEST_DATABASE_URL`: base
exclusiva terminada en `_test`, descartable. `NODE_ENV`: development/test/production;
`HOST`: 0.0.0.0; `PORT`: 3000 (configurable). Pool: cinco conexiones; timeouts de
conexión/statement/query de 1 s y presupuesto readiness de 1.5 s.

Compose persiste desarrollo en volumen `postgres` y mantiene tests en tmpfs en
puerto 5433. `docker compose down` conserva desarrollo; no usar `down -v` con datos
que deban preservarse. Las contraseñas de ejemplo son exclusivamente locales.

## Comandos

| Comando                             | Responsabilidad                                      |
| ----------------------------------- | ---------------------------------------------------- |
| `pnpm dev`                          | Vite y backend en watch                              |
| `pnpm build`                        | Contratos, servidor y SPA                            |
| `NODE_ENV=production pnpm start`    | Fastify sirve SPA y API del mismo origen             |
| `pnpm lint`                         | Biome lint                                           |
| `pnpm format` / `pnpm format:check` | Formatear / comprobar formato                        |
| `pnpm typecheck`                    | TypeScript strict por workspace                      |
| `pnpm test`                         | Unit y propiedades de contratos/configuración        |
| `pnpm test:integration`             | PostgreSQL real y Fastify inject; requiere build web |
| `pnpm test:e2e`                     | Chromium, deep links, recargas y navegación          |
| `pnpm db:generate`                  | Drizzle Kit; revisar SQL antes de aceptar            |
| `pnpm db:migrate`                   | Migraciones versionadas con rol migrador             |

```sh
pnpm build
pnpm test
TEST_DATABASE_URL=postgres://derby:local_only@localhost:5433/derby_test pnpm test:integration
pnpm exec playwright install chromium
pnpm test:e2e
```

**Integración elimina los schemas public/drizzle de la base `_test`.** Utilizar
exclusivamente la base descartable proporcionada; nunca datos reales.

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
docker build -t derby:m01 .
docker run --rm --name derby-m01 -p 3200:3000 \
  -e DATABASE_URL=postgres://derby_runtime:local_only@host.docker.internal:5432/derby derby:m01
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

`render.yaml` es orientativo, **no aplicado**. Un Web Service Docker y PostgreSQL
privado, misma región (Oregon candidata), sin autodeploy. Antes de contratar,
verificar planes/capacidades/precios: web objetivo 512 MB/0.5 CPU, PG 1 GB/0.5 CPU.
No hay autorización de gasto ni deployment. Configurar DATABASE_URL con rol runtime
sobre conexión privada, jamás con el propietario entregado por el proveedor.

Tras autorización: crear recursos y roles con secrets del proveedor, aplicar
migraciones una vez con migrador, provisionar grants, desplegar imagen y verificar
HTTPS, `/health/live`, `/health/ready`, `/admin`, `/tv`, recargas y assets; confirmar
404 JSON para `/api/missing` y `/health/missing`, ausencia de Swagger en producción,
logs sin secretos y latencia desde un dispositivo real. No considerar cloud
validado hasta registrar evidencia.

CI en PR/push main instala frozen lockfile, lint/formato/tipos/unit, construye,
prueba migraciones en PG real vacío, integración, Chromium y build/arranque Docker.
Ejecución remota requiere publicar rama/PR; no se ha realizado desde este checkout.

## Estructura y documentación

`apps/server`: configuración/Fastify/DB/migraciones. `apps/web`: shells y cliente
HTTP. `packages/contracts`: Zod compartido. `packages/domain`: límite puro reservado
sin lógica futura. `tests`: unit/integration/e2e. `scripts`: migrador y permisos.
`docs/specifications`: snapshots fieles de Notion con origen, fecha y versión.
`AGENTS.md`: reglas de trabajo e invariantes para próximos milestones.
`docs/runbooks/m01-report.md`: evidencia y pendientes de esta entrega.

## Troubleshooting

- Docker no conecta: iniciar Docker Desktop y esperar `docker info`.
- Puerto ocupado: ajustar Compose y URL correspondiente; no matar procesos ajenos.
- Ready 503: comprobar URL, rol runtime, grants y `docker compose ps`.
- Error de migración: usar MIGRATION_DATABASE_URL, revisar SQL y permisos; no resetear datos útiles.
- SPA sin assets: ejecutar `pnpm build` antes de start/integración.
- E2E sin navegador: `pnpm exec playwright install chromium`.
- No editar lockfile manualmente; usar la versión pnpm fijada.

## M02 — Acceso y cuentas

Implementación y verificación local en `docs/runbooks/m02-report.md`.
Configurar APP_ORIGIN exacto, AUTH_HMAC_KEY y AUTH_PEPPER independientes (mínimo
32 caracteres cada uno), FAMILY_ACCESS_KEY (mínimo 16). Generarlos con un gestor
de secretos o `openssl rand -base64 32`, uno por variable; conservarlos fuera del
repositorio. Cambiar HMAC o pepper impide verificar credenciales existentes.
Producción exige APP_ORIGIN HTTPS. Fastify no confía en forwarded headers; el
proxy TLS debe conservar Origin. El acceso HTTP remoto no es compatible.

En desarrollo usar `http://localhost:5173` con el proxy Vite. Chromium trata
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

Rotación familiar: detener el único proceso servidor y confirmar que no quedan
instancias atendiendo; generar una nueva FAMILY_ACCESS_KEY en configuración segura;
revocar las sesiones familiares con el comando de mantenimiento descrito en el
reporte; confirmar commit antes de arrancar con la nueva clave. No hay endpoint
ni seed de edición; hasta M03 el login familiar solo es ensayable con fixture.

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

El cliente limita cada request a 15 s, rechaza destinos externos y redirects y
no reintenta mutaciones. La vista privada se limpia al perder/cambiar sesión.
El editor mínimo permite todas las claves aprobadas del catálogo v1, con preview
SVG local y fallback; no editor avanzado ni fotografías.

`TEST_DATABASE_URL=... pnpm test:integration`, `pnpm test:e2e` y
`TEST_DATABASE_URL=... pnpm test:docker` **reinicializan datos de prueba**: ejecutar
en secuencia y exclusivamente sobre bases descartables `*_test`. Integración
incluye pruebas de terminal con Python 3 (stdlib pty, macOS/Linux). Docker requiere
haber ejecutado `docker build -t derby:m02 .`; el smoke crea un rol efímero
restringido, prueba login/reset/familia por HTTP y retira rol/contenedor al terminar.
Nunca usar estas credenciales ficticias en una base real. CI incorpora el smoke;
la ejecución remota requiere publicar la rama, lo cual no se hizo desde este chat.

Para usar la aplicación localmente: configurar secretos en .env, migrar/grants
según bootstrap, construir, ejecutar `pnpm auth:bootstrap-admin` en terminal
privada y `pnpm dev`; abrir http://localhost:5173/admin. No ejecutar bootstrap
otra vez si ya existe admin. Entregar credenciales en privado. Family requiere
una edición existente; no hay creación de ediciones de producción en M02.
No iniciar M03 ni desplegar hasta su autorización correspondiente.
