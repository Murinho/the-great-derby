# Gran Derby Navideño

Aplicación familiar temporal; carreras físicas, DC ficticias, ~25 usuarios y margen
para 50 conexiones SSE. PostgreSQL es la única fuente autoritativa.
Priorizar simplicidad, fiabilidad e integridad. No expandir el milestone.

## Fuentes y precedencia

- [Funcional / BR](https://app.notion.com/p/43754992a5b081aaa467f49547ae7a2e): reglas de negocio.
- [Aceptación / AC](https://app.notion.com/p/43754992a5b081f3a196db560805e61b): criterios funcionales.
- [Visual](https://app.notion.com/p/43654992a5b081a4aa07dd9ee3bbaeb9): presentación.
- [Arquitectura](https://app.notion.com/p/43754992a5b08142ab73d091d395a818): límites y ADR.
- [Datos 05.1–05.6](https://app.notion.com/p/43754992a5b0819d874ddb93afdc24c9): esquema normativo.
- [API 06.1–06.5](https://app.notion.com/p/43754992a5b081049726c2fd34b862e0): contratos normativos.
- [Roadmap](https://app.notion.com/p/43754992a5b0819e9327c94d4ebc2629): orden de implementación.

Copias fieles fechadas en docs/specifications; títulos y versiones en cada fuente.
Un índice no sustituye el contenido de una subpágina. Consultar las reglas afectadas.
No inventar columnas, contratos, ratings, participantes ni historia.
No modificar reglas aprobadas sin decisión explícita del organizador.

## Arquitectura y convenciones

- pnpm workspaces, TypeScript strict, ESM y extensiones .js en imports TS locales.
- apps/web: React/Vite, rutas participante/admin/TV; jamás importar persistencia.
- apps/server: Fastify, configuración, composición y PostgreSQL/Drizzle.
- packages/contracts: Zod y tipos inferidos, nunca filas ORM expuestas al cliente.
- packages/domain: funciones puras; independiente de React/Fastify/PG.
- SQL snake_case; TS camelCase; nombres de constraints explícitos.
- Biome para formato/lint. Dependencias concretas y lockfile obligatorio.
- No Nx/Turbo, Redis, workers, colas, WebSockets, SSR ni capas genéricas de repositorios.
- No añadir paquetes opcionales sin uso real.
- M01 implementa solo salud y shells: no auth, economía, Elo, SSE ni apuestas funcionales.

## Integridad para futuros milestones

- Toda escritura competitiva bloquea primero la fila Edition, misma transacción.
- READ COMMITTED para comandos; snapshots compuestos REPEATABLE READ.
- Idempotencia persistente: actor/intención/fingerprint autorizados; comprobante y
  efectos atómicos. Nunca commit de operación incompleta ni dedupe solo en memoria.
- Ledger append-only: runtime sin UPDATE/DELETE/TRUNCATE; migrador separado.
- Wallet y ledger se reconcilian exactamente; ninguna acreditación por seed.
- Una apuesta por edición/duelo/owner incluso voided; jamás cancelación por captura.
- SSE únicamente después del commit; cliente reconsulta estado autoritativo.
- TV/family_viewer son lectura y presentación; replay no cambia resultados.
- No escrituras offline; no asumir rechazo definitivo tras timeout de red.
- DC/centésimas: NUMERIC sin typmod, entero finito, bigint en TS, strings JSON.
- Versiones: BIGINT/string canónico; jamás convertirlas a JavaScript Number.
- Elo NUMERIC(20,12), probabilidad NUMERIC(31,30), strings fijos 12/30 decimales.
- Validar escala antes de persistir; decimal.js precisión 60 cuando se implemente Elo.
- Elo inicial y evolucionado 1200..1800; default 1500, escala 1000, K=32.
  Transferencia común limitada por ambos márgenes; base máxima 5.00x, sin cap de
  poderes. Decisión vigente: docs/decisions/2026-12-21-elo-base-odds.md.
  No floats para pagos.
- Rollback compensatorio limitado; no borrar historia ni reabrir apuestas.

## Desarrollo y verificaciones

Consultar README para bootstrap y credenciales locales ficticias.

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait
pnpm db:migrate
pnpm build
pnpm dev
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
TEST_DATABASE_URL=postgres://derby:local_only@localhost:5433/derby_test pnpm test:integration
pnpm test:e2e
docker build -t derby:m01 .
```

Los tests de integración destruyen schemas solo en una base dedicada *_test.
No apuntarlos a una BD compartida, de desarrollo con datos útiles o producción.
Las pruebas de constraints no demuestran la lógica transaccional futura.

## Migraciones y entrega

- pnpm db:generate; revisar SQL y snapshots Drizzle antes de aceptar.
- FKs circulares en migración posterior a claves candidatas.
- No editar migraciones ya aplicadas fuera del bootstrap local descartable.
- Aplicar con MIGRATION_DATABASE_URL; runtime usa DATABASE_URL restringida.
- No schema push en producción; no resets, force pushes ni merge directo a main.
- Nunca versionar secretos, dumps, PIN, tokens, fotos ni datos familiares reales.
- No SQL, stack traces o connection strings en respuestas o logs.
- No contratar ni desplegar cloud sin autorización explícita; no modificar Notion.
- DoD por milestone: alcance completo, pruebas pertinentes ejecutadas, build/lint/
  typecheck verdes, docs y evidencia; declarar verificaciones pendientes con motivo.
- Gate cloud separado del local. No iniciar el siguiente milestone por anticipación.
