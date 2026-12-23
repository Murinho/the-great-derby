# Mis pronósticos y Movimientos — rediseño aprobado

Verificación local: 2026-12-20. Referencias: las dos imágenes adjuntas a la
solicitud, usadas únicamente como dirección visual. Sus cifras no son datos del
torneo. Reglas consultadas: BR 07/09/10, datos 05.1/05.4/05.5, read models 06.2 y
criterios de aceptación, desde los snapshots de `docs/specifications`.

## Cambios

- `apps/web/src/predictions.tsx`: tarjetas con carrera, estado, elección,
  resultado neto principal, Apostado/Cuota/Retorno total y pie de poder.
  Pendiente no anticipa el resultado; devolución/anulación son neutrales.
  El poder muestra el estado de ese pronóstico: reservado, consumido o liberado,
  sin afirmar que un poder liberado siga disponible si se utilizó posteriormente.
- `apps/web/src/predictions.css`: superficies marfil, texto verde, ganancias
  verdes y pérdidas terracota; panel único de movimientos con separadores,
  columnas alineadas, cifras completas y adaptación móvil.
- `apps/web/src/lib/balance-history.ts`: mapeo puro con `bigint`. Neto del
  pronóstico = payout autoritativo menos stake. Cambio de liquidación = delta
  disponible más delta reservado; la pérdida no se confunde con otro débito.
  Reserva muestra la cantidad comprometida sin signo. Devolución muestra el
  crédito al disponible. Compensación distingue sus cambios disponible/reservado.
  Crédito inicial y compensaciones permanecen visibles.
- `packages/contracts/src/tournament.ts` y
  `apps/server/src/editions/economy.ts`: `availableAfter` obligatorio en cada
  movimiento privado. Se acumula el historial completo de esa edición/owner
  por ID del ledger en PostgreSQL y se presenta por ID descendente. El lock de
  Edition serializa las escrituras antes de asignar esos IDs; timestamps iguales
  o engañosos no alteran el orden. La lectura conserva REPEATABLE READ.

No hay migración, saldo duplicado persistido, backfill, nuevo débito ni cambios
en comandos de apuesta, liquidación, devolución o poderes. Los retornos efectivos
proceden del ledger; no se calculan desde cuotas mostradas. La vista existente
recibe el historial completo y no tenía paginación; se conserva ese comportamiento
y los estados de carga, error y vacío del contenedor.

## Verificación ejecutada

- `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: correctos.
- `pnpm test`: 115 pruebas, correctas; incluye cuatro pruebas nuevas de mapeo,
  estados, ejemplos +6,050/−7,182, precisión superior a Number.MAX_SAFE_INTEGER
  y validación del nuevo campo.
- `pnpm test:integration`: 156 pruebas correctas sobre la base local dedicada
  `_test`. Se ampliaron escenarios de victoria, derrota, devolución, compensación
  e importes grandes para verificar cada saldo histórico, no solo el saldo final.
- Regresión adicional `historical available` en `database.test.ts`: correcta,
  ejecutada separadamente tras añadirla. Verifica el orden por ID con timestamps
  deliberadamente invertidos y aislamiento entre wallets.
- `pnpm test:e2e:m04`: 1 prueba correcta, incluida confirmación delegada,
  respuesta perdida, comprobante, cierre y saldo privado.
- `pnpm test:e2e:m05`: 1 prueba correcta. Comprueba pendiente, reservado,
  victoria, derrota, consumo, devolución y liberación; además de resultados
  provisionales y recuperación. Revisión visual en 320/360/390/430/1440 px,
  zoom 200%, nombre largo y cantidades de 268 dígitos sin desbordamiento.
- `pnpm test:e2e:m06`: 2 pruebas correctas; incluida anulación oficial con badge
  neutral, neto cero, devolución y saldo histórico de cada entrada.
- `git diff --check`: correcto.

Las pruebas E2E se ejecutaron en secuencia con Chromium y la misma base `_test`.
Los datos extremos son fixtures de lectura aislados; no se escriben en la BD.
Las capturas de evidencia ocultan la navegación fija cuando es necesario para
que no tape el contenido al capturar una sección larga.

## Evidencia y límites

[Victoria móvil](../evidence/balance-redesign/balance-won-390.png),
[320 px](../evidence/balance-redesign/balance-won-320.png),
[escritorio](../evidence/balance-redesign/balance-won-1440.png),
[pendiente](../evidence/balance-redesign/balance-pending-360.png),
[derrota y poder](../evidence/balance-redesign/balance-lost-power-360.png),
[devolución](../evidence/balance-redesign/balance-refunded-390.png),
[anulación](../evidence/balance-redesign/balance-annulled-390.png),
[importes extremos](../evidence/balance-redesign/balance-huge-320.png).

No se repitieron WebKit ni Docker: esta verificación visual corresponde a
Chromium local; no se cambiaron infraestructura, dependencias ni empaquetado.
Sin despliegue cloud ni cambios en Notion.
