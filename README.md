# Gran Derby Navideño 2026

Base M01 del torneo familiar de carreras físicas. Derby Coins son puntos ficticios
sin valor monetario. Solo health endpoints y shells participante, admin y TV;
ninguna funcionalidad competitiva ni autenticación todavía.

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
Los únicos endpoints funcionales son GET `/health/live` (200 sin BD) y
GET `/health/ready` (200 con BD, 503 al fallar o vencer timeout).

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
