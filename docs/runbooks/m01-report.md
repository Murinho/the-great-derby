# M01 — Evidencia local, 2026-12-15

## 1. Alcance implementado

Monorepo pnpm con TS strict, contratos fundamentales Zod exactos, Fastify con
configuración validada/logging/request IDs/errores sanitizados/pool5/shutdown,
14 tablas Drizzle, migraciones SQL versionadas, PostgreSQL local y tests aislados,
SPA React con tres shells, OpenAPI generado y Swagger solo desarrollo, Docker
multi-stage no root, CI y configuración Render orientativa. Sin lógica M02.

## 2. Estructura

```text
apps/server/{src/{db,app.ts,config.ts,main.ts},drizzle}
apps/web/{src/{lib,main.tsx,participant.tsx,admin.tsx,broadcast.tsx,style.css},index.html,vite.config.ts}
packages/{contracts,domain}/src
tests/{contracts.test.ts,integration,e2e}
scripts/{migrate.ts,runtime-grants.sql}
docs/{specifications,runbooks}
.github/workflows/ci.yml
AGENTS.md README.md Dockerfile compose.yaml render.yaml
package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig*.json biome.json .env.example
```

## 3. Decisiones

Node 26.13.1 confirmado LTS Lithium por `process.release`; pnpm 10.34.10 fijado.
Dependencias directas exactas; lockfile reproducible. Fastify 5/Zod 4/provider 6/
Swagger 9/UI 5 comprobados juntos mediante generación real OpenAPI en tests.
El callback de rutas se registra después de Swagger: registrar rutas demasiado
pronto producía documento vacío y fue corregido. FKs compuestas/circulares en SQL
posterior; snapshots Drizzle conservan todas las FKs para no generar drift.
Defaults BIGINT con SQL `0`: Drizzle Kit no serializaba un default JS bigint.

Paleta basada en tokens propuestos del design system; tipografías fallback
serif/sans locales, sin descarga ni pantallas finales. Shells lazy y provider Query;
no datos competitivos inventados. Fallback SPA limitado a rutas web existentes.
Permisos se provisionan fuera de migraciones de esquema para no exigir CREATEROLE
al migrador administrado; runtime distinto y sin privilegios de modificar ledger.

## 4. Dependencias

Root: TypeScript, Biome, Vitest, fast-check, Playwright, tsx, Drizzle Kit, tipos Node/PG,
y pg/Drizzle para tooling/tests. Server: Fastify, Pino, Zod, pg, Drizzle, static,
Swagger/UI, provider Zod y contracts. Web: React/DOM, React Router, Query, Zod,
contracts; Vite, plugin React, Tailwind/Vite y tipos React en desarrollo.
Versiones concretas en cada package.json y lockfile; sin librerías opcionales sin uso.

## 5. Migraciones y datos

- `0000_hard_calypso.sql`: 14 tablas, 12 enums, identity ALWAYS, PK/UQ/CHECK/índices.
- `0001_scope_foreign_keys.sql`: 41 foreign keys RESTRICT, scopes compuestos y ciclos.
- Migradas desde vacío en PostgreSQL 18.1 real en tests y en instancia local de desarrollo.
- `pnpm db:generate` posterior: **No schema changes, nothing to migrate**.
- NUMERIC sin typmod para DC/deltas; R(20,12), P(31,30), versiones BIGINT.
- Test confirma exactamente 14 tablas públicas, excluyendo metadata Drizzle.
- Fixtures ficticios se revierten por ROLLBACK; ninguna acreditación por seed.

## 6. HTTP

GET /health/live: 200 sin consulta PG. GET /health/ready: 200 si PG disponible,
503 genérico ante rechazo/error/timeout; sin secretos. OpenAPI de tests contiene
exactamente ambos paths. Swagger UI únicamente NODE_ENV=development.
API/health desconocidos y assets faltantes dan 404 JSON.

## 7. Verificaciones reales

- Frozen install y strict-peer-dependencies: correctos.
- Biome lint y format check: correctos.
- Typecheck de cuatro workspaces y tooling/tests: correcto.
- Unit: **3 tests pasan**, incluyendo fast-check de enteros de hasta 701 dígitos.
- Integración: **5 tests pasan** en dos archivos; cada caso DB verifica múltiples
  constraints con savepoints. Incluye PG real disponible y conexión rechazada,
  timeout inyectado, liveness independiente, privacidad, OpenAPI, SPA/assets/404.
- DB: duplicados de participación, apuesta incluso voided, poder, intento,
  resultado efectivo, inicialización, efecto de revisión y compensación;
  FK de edición cruzada, NULL bypass, negativos/fracciones/NaN/±Infinity,
  saldo mayor que BIGINT; runtime sin UPDATE/DELETE/TRUNCATE del ledger.
- Playwright Chromium: **3 tests pasan**, deep links, recarga y navegación en /,/admin,/tv.
- Build frontend/backend: correcto; chunks lazy generados.
- Docker: imagen construida y arrancada; uid 1000(node); live/ready 200,
  admin/TV HTML y health/assets desconocidos 404. Readiness también verificada
  con rol runtime restringido en PostgreSQL local.

Los fixtures solo prueban constraints; no constituyen pruebas de servicios de
apuestas/liquidación, autorización de negocio, concurrencia ni AC futuros.
No se afirma cobertura exhaustiva de cada columna/enum mediante inserciones.

## 8. Comandos ejecutados

Comandos principales finales (desde raíz):

```sh
node --version
node -p 'JSON.stringify(process.release)'
pnpm --version
docker --version
docker info --format '{{.ServerVersion}}'
git status --short --branch
git log -1 --oneline
git switch -c feat/m01-project-foundation
pnpm install --frozen-lockfile
pnpm db:generate
pnpm exec drizzle-kit generate --custom --name scope_foreign_keys
docker compose up -d --wait
MIGRATION_DATABASE_URL=postgres://derby:local_only@localhost:5432/derby pnpm db:migrate
pnpm exec biome migrate --write
pnpm exec biome check --write .
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
TEST_DATABASE_URL=postgres://derby:local_only@localhost:5433/derby_test pnpm test:integration
pnpm exec playwright install chromium
pnpm build
pnpm test:e2e
docker build -t derby:m01 .
docker compose exec -T postgres psql -U derby -d derby -c "CREATE ROLE derby_runtime LOGIN PASSWORD 'local_only'"
docker compose exec -T postgres psql -U derby -d derby < scripts/runtime-grants.sql
docker run -d --name derby-m01-smoke -p 3200:3000 -e DATABASE_URL=postgres://derby_runtime:local_only@host.docker.internal:5432/derby derby:m01
curl --fail http://localhost:3200/health/live
curl --fail http://localhost:3200/health/ready
curl --fail http://localhost:3200/admin
curl --fail http://localhost:3200/tv
docker exec derby-m01-smoke id
git diff --check
```

Instalaciones mediante `npx -y pnpm@10.34.10 add -DwE ...` y
`pnpm --filter <workspace> add -E ...`; paquetes detallados en sección 4.
Se ejecutaron iteraciones fallidas antes de corregirlas: falta de pg/Zod en el
workspace de tests/web, tipos CSS Vite, parser Tailwind Biome, default bigint de
Drizzle Kit, callback fast-check que devolvía undefined, refine URL que lanzaba
excepción y orden/encapsulación de Swagger. Todas corregidas y reejecutadas.
Biome ahora respeta .gitignore para excluir resultados generados de Playwright.
Un curl inmediatamente tras docker run encontró reset de conexión durante
arranque; repetir con servicio disponible confirmó respuestas correctas.

## 9. Ejecución local

Seguir README desde cero; Node/pnpm fijados, Compose, .env, migrador y grants,
build y dev. Para producción local: NODE_ENV=production pnpm start.

## 10–11. CI, Docker y deployment

Workflow implementado para PR/push main, sin deployment automático.
GitHub Actions remoto **no ejecutado**: rama no publicada ni PR creado.
Docker local verificado. Render preparado como orientación, sin recursos creados.
Gate remoto pendiente de autorización explícita de cuenta/planes/costo/región;
verificar precios/capacidad/TLS/rol restringido/HTTPS y smoke remoto según README.
No afirmar cloud validado ni readiness de operación real del torneo.

## 12. Git

Rama feat/m01-project-foundation sobre main HEAD 3a59336. README modificado y
archivos nuevos del bootstrap sin commit; ningún cambio previo del usuario.
No push, merge ni modificación de Notion. Sin secretos reales versionados.

## 13–14. Problemas y pendientes

Docker estaba detenido: se inició Docker Desktop y verificó PG real.
No hay fuentes requeridas inaccesibles; snapshots incluyen 05.1–05.6 y 06.1–06.5.
Las subpáginas funcionales/visuales fuera del alcance M01 siguen enlazadas desde
sus índices, y deberán consultarse/exportarse antes de implementar sus módulos.
Pendientes: ejecución remota de CI y gate cloud. No se probaron dispositivos
físicos ni carga de 50 SSE (SSE fuera de M01). No se contrató infraestructura.

## 15. Definition of Done

- [x] Monorepo/stack/versiones/strict/lockfile.
- [x] 14 tablas, migraciones PG real y constraints relevantes.
- [x] Health, contratos, tres rutas shell y producción single-origin.
- [x] Compose, Docker build/arranque/no-root.
- [x] CI configurado; equivalentes locales verificados.
- [x] AGENTS, README, snapshots versionados y evidencia.
- [x] Lint/formato/tipos/tests/build locales.
- [ ] GitHub Actions remoto observado.
- [ ] Gate cloud: pendiente de autorización, contratación y smoke remoto.

## 16. Handoff M02

Base disponible; no se inició M02. Leer contratos de auth y fuentes funcionales
antes de añadir sesiones/credenciales reales. Utilizar schema aprobado, rol runtime
restringido, error envelope y contratos; no implementar economía/SSE antes de sus
milestones. Publicar/revisar rama y observar CI antes de integrar en main.

Smoke final de imagen reconstruida: /,/admin,/tv y assets 200;
/api/missing,/health/missing,/assets/missing.js,/docs 404 JSON.
Cierre SIGTERM del contenedor: exit code 0; contenedores smoke retirados.
Compose PostgreSQL local y test permanecen disponibles.
