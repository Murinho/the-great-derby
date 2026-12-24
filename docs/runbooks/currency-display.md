# Representación de importes con $

Cambio de presentación solicitado por el organizador: los puntos ficticios del
juego se muestran con `$` delante del importe. Se conserva la aclaración de que
carecen de valor monetario. Las especificaciones históricas mantienen la
terminología original.

`apps/web/src/lib/coins.ts` conserva `bigint` y agrupación `es-MX`, añadiendo el
símbolo y conservando el signo (`-$1,234`). Los componentes que ya indican un
cambio conservan su signo original (`+$100`, `−$100`). `tvWealth` conserva el
umbral, los dígitos y la notación de aproximación para importes muy grandes.
La clasificación reutiliza `coins`; el resumen administrativo conserva su
representación numérica anterior sin agrupación.

Superficies revisadas: saldos, pronósticos propios y delegados, revisión y
confirmación, retornos, ganancias/pérdidas, reembolsos, movimientos, estadísticas,
clasificación, campeonatos, configuración y avisos de crédito inicial, escenas de
TV, tooltips, nombres accesibles y aclaraciones de puntos ficticios. Se retiró el
sufijo `DC` generado por CSS en móvil. Los inputs solo cambian su etiqueta a
`Cantidad ($)`; su valor editable y el payload siguen siendo strings numéricos.

La auditoría final de `apps/web` no encuentra `DC` ni `Derby Coins` como denominación
visible. Las coincidencias parciales en `BROADCAST` son identificadores internos;
las referencias de dominio, contratos y documentación histórica conservan su
significado. Sin cambios en servidor, contratos, esquema, migraciones,
dependencias, cálculos, validaciones ni reglas de negocio.

Verificación local:

- `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: correctos.
- `pnpm test`: 227 pruebas correctas, incluidos siete casos de formato monetario.
- Playwright con `playwright.participant-design.config.ts`: clasificación,
  resúmenes y pronósticos confirmados; 17 pruebas correctas. Anchos 320–1440,
  zoom, signos, cero, montos grandes, ausencia de datos, carga y poderes ×1/×2/×3.
- `playwright.tv.config.ts`, `tv-match.spec.ts`, filtro `balances, exact tooltips`:
  dos pruebas correctas, TV 1080p/4K, cero, aproximación, tooltips exactos y premios.
- Playwright con PostgreSQL local dedicada de pruebas: `tournament.spec.ts` (2),
  M04 `predictions.spec.ts` (1), M05 `race.spec.ts` (1), M06 `recovery.spec.ts` (2),
  M07 `broadcast.spec.ts` (2). Ejecución secuencial. Las pruebas M04 verifican
  expresamente `amount: "100"` en solicitudes propias y delegadas.

Capturas revisadas con datos exclusivamente ficticios:
[Saldo móvil](../evidence/currency-display/participant-wallet-390.png),
[revisión admin móvil](../evidence/currency-display/admin-review-390.png),
[clasificación TV](../evidence/currency-display/tv-ranking-1080.png),
[importe grande TV](../evidence/currency-display/tv-ranking-large-1080.png).

Alcance de la verificación: Chromium local. No se ejecutaron WebKit, la suite
separada de integración ni Docker smoke; tampoco se desplegó o verificó cloud.
El build emitió avisos de anotaciones de dependencias Zod/Rollup y completó
correctamente. Las capturas de milestones previos conservan su evidencia histórica.
