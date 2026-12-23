# Elo mostrado dentro de 1200–1800

La tarjeta del último ganador mostraba únicamente la diferencia de Elo. Con un
ganador en 1800, la transferencia común aprobada es cero: el texto «0 ELO» era
el cambio, no una reasignación del rating. Por solicitud del organizador, la
tarjeta muestra únicamente el Elo resultante de la revisión efectiva. Un ganador
en el techo conserva «1800 ELO»; no se presenta el delta ni la etiqueta «Cambio».

Roster, administración y vista previa validan el valor exacto con el rango
1200–1800 antes de formatearlo. Un valor nulo, malformado o fuera de rango se
presenta como «—», sin acreditarle 0, 1200 o 1500. La tarjeta del ganador omite
resultados cuyos ratings requeridos sean inválidos. Los valores válidos se
redondean solo para presentación; el formulario administrativo conserva hasta
12 decimales y el default de alta continúa siendo 1500.

Se conserva la [regla Elo 1.1](../decisions/2026-12-21-elo-base-odds.md): una sola
transferencia limitada por ambos márgenes, sin cambios en cálculos, contratos,
liquidación ni datos históricos. Las lecturas siguen admitiendo evidencia
histórica; la UI no la transforma en un rating válido inventado.

La regresión cubre ambos lados del duelo: ganador en 1800, perdedor en 1200,
ambos en 1200, y valores a una unidad de la escala decimal de cada límite.
Integración verifica ratings persistidos, snapshots tras recrear el servicio y
reintento idempotente sin doble liquidación. Los valores actuales y congelados
0, 1199.999999999999 y 1800.000000000001 deben rechazar la liquidación sin
efectos parciales. Pruebas de propiedades verifican rango y conservación con
ratings fraccionarios. Chromium verifica límites, recarga, actualizaciones,
rollback, ambos ganadores y presentación móvil.

Verificación local de la corrección inicial de límites:

- `pnpm test`: 200 pruebas aprobadas.
- `TEST_DATABASE_URL=<base dedicada *_test> pnpm test:integration`: 179 aprobadas.
- `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: aprobados.
- `pnpm test:e2e`: 43 pruebas aprobadas en Chromium.
- `pnpm test:e2e:m05` y `pnpm test:e2e:m06`: 2 + 2 pruebas aprobadas.
- `pnpm exec playwright test --config playwright.m07.config.ts tests/e2e-m07/participant-roster.spec.ts`:
  5 pruebas aprobadas; límites y actualizaciones a 320/375/390/430/1200 px.
- Inspección de la tarjeta a 320 px (participante) y 360 px (administrador):
  rating total y cambio distinguibles, sin desbordamiento.

La primera ejecución M05 detectó una expectativa obsoleta de cronómetro público:
el commit `db264b8` ya había retirado ese componente. La prueba ahora verifica
«En carrera» en el duelo y ausencia del cronómetro público, conservando las
verificaciones del reloj administrativo.

Se descartaron los archivos de evidencia histórica regenerados automáticamente
por los ensayos. No se ejecutaron WebKit, Docker ni la suite M07 completa: el
cambio afecta presentación, sin modificaciones de servidor, migraciones o
dependencias. No se modificaron datos de desarrollo ni se desplegó cloud.

Ajuste posterior de presentación: retirados el delta, su cálculo web y su estilo.
La tarjeta conserva únicamente el Elo resultante validado dentro de 1200–1800.
Reejecutados `pnpm test` (200 aprobadas), build, lint, formato y typecheck, y la
prueba Chromium `tests/e2e-m05/latest-winner.spec.ts` (aprobada). Esta última
verifica que toda la insignia contiene solo el Elo total, sin «Cambio», en ambos
límites y lados ganadores, con recarga y recuperación del snapshot. Captura
actual a 320 px inspeccionada; sin desbordamiento. No se repitió integración:
este ajuste no modifica cálculo de dominio, persistencia ni contratos.
