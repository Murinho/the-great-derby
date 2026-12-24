# Tabla de clasificación en TV

Rediseño de presentación solicitado por el organizador, limitado a la tabla de
«Clasificación por saldo» en `/tv`. La referencia aprobada se aplica a la superficie
crema, bordes dorados, medallones, identidad, importes e indicadores de movimiento.
El título, masthead, fondo, márgenes y otras escenas conservan su composición.

## Implementación y alcance

- `apps/web/src/broadcast-renderer.tsx`: variante explícita `tv`, tabla semántica con
  encabezados de columna, medallones por puesto global y nombres accesibles para
  movimientos. Conserva la variante estándar de la vista previa administrativa.
- `apps/web/src/broadcast.tsx`: activa exclusivamente la variante de TV.
- `apps/web/src/tv-leaderboard.css`: estilos bajo `.tv-leaderboard--medallions`.
- `tests/e2e-m07/tv-leaderboard.spec.ts`: regresiones de tabla, cobertura de páginas,
  estados y aislamiento respecto a administración.
- `tests/e2e-m07/tv-playback.spec.ts`: adapta dos selectores de puesto al contenido
  de las celdas semánticas; conserva sus aserciones y secuencia.
- `playwright.tv.config.ts`: incluye las nuevas pruebas en la suite local sin BD.

Se mantienen seis participantes por página; por petición posterior del organizador,
la rotación es cada ocho segundos. Después de victoria, la clasificación completa
una pasada por todas las páginas antes de continuar al bracket o premiación.
La última página parcial recibe los mismos ocho segundos. No hay
bloques adicionales ni relleno para páginas incompletas. El pie se omite solo en
TV, sin su separador ni espacio reservado. La vista previa de administración
conserva su tabla y pie anteriores, conforme al alcance solicitado.

Los medallones utilizan el puesto suministrado por el snapshot mostrado, incluido
el anterior durante la transición existente; los empates comparten tratamiento.
La primera posición incorpora corona y un fondo champán suave. Se reutilizan
`BroadcastPortrait`/`ParticipantPhoto`, su carga/fallback, `coins` y `tvWealth`.
Los importes permanecen alineados a la derecha y no se separa el símbolo `$`.
Los textos excepcionalmente largos usan un tamaño menor para caber, sin alterar
su contenido ni introducir una nueva abreviación. El formato científico ya
existente de `tvWealth` y el tooltip exacto se conservan para valores extremos.

La convención existente sigue siendo puesto anterior menos puesto actual:
positivo sube, negativo baja y cero no cambia. La ausencia de comparación no se
convierte en cero; conserva su raya y se identifica como no disponible mediante
nombre accesible. El instante de revelación, el movimiento de las filas, los
relojes, suscripciones, consultas y cálculos no cambian.

No se modifican participantes, clasificación administrativa, backend, contratos,
persistencia, liquidación, datos reales ni dependencias.

## Evidencia visual

Capturas con datos sintéticos exclusivos de pruebas, nunca semillas de aplicación:

- [TV 1280×720](../evidence/tv-leaderboard/table-1280.png).
- [TV 1920×1080](../evidence/tv-leaderboard/table-1920.png).

Los fixtures de transporte conservan el indicador de reconexión existente. Las
pruebas también guardan en `test-results` capturas de la página parcial final,
importes exactos de 24 dígitos, movimientos/fotos y vista previa administrativa.
Los colores de texto sobre los extremos de los gradientes de medallas tienen una
relación mínima calculada de 4,87:1; subida 7,25:1, bajada 6,81:1 y neutral 5,79:1.

## Verificación

- `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: correctos.
- `pnpm test`: 227 pruebas correctas en 24 archivos.
- `pnpm exec playwright test --config playwright.tv.config.ts`: 18 casos correctos
  en Chromium. Incluyen tabla, bracket, duelo, importes normales/cero/extremos a
  1080p y 4K, reproducción normal/reducida, reconsulta, desconexión, replay y
  corrección. Se conservaron las aserciones existentes.
- `pnpm exec playwright test --config playwright.participant-design.config.ts
  participant-classification.spec.ts`: cuatro casos correctos (320, 375, 390 y
  430 px), con los valores y actualizaciones autoritativos de participantes.
- WebKit: los cinco casos nuevos de tabla/estados/admin y los casos de reproducción
  normal e incorporación tardía pasaron. Una ejecución del caso existente de
  reproducción reducida falló al esperar victoria después de un replay (seguía
  mostrando bracket). Coincidió con un build paralelo; no se ha establecido la
  causa. El mismo caso pasó en tres repeticiones consecutivas aisladas, sin
  modificar sus tiempos, aserciones ni lógica de reproducción:
  `pnpm exec playwright test --config playwright.tv.config.ts tv-playback.spec.ts
  --browser webkit --grep 'TV playback with reduce' --repeat-each 3`.

Las regresiones nuevas comprueban todos los participantes de una lista de 25 a
través de cinco páginas y el regreso a la primera, posiciones globales de dos
dígitos, empates, medallas, ausencia del pie, límites de celdas y márgenes seguros
en 720p/1080p, importe exacto de 24 dígitos, foto válida/fallida/iniciales, subida,
bajada, comparación ausente, cambio cero, listas vacías/pequeñas/parciales,
carga/error y aislamiento de la vista previa administrativa. También comparan
el marcado exterior del título/masthead y el fondo entre ambas variantes.

Se inspeccionaron las capturas de 720p y 1080p, la página final de un participante,
los movimientos/fotos y el importe exacto grande. No se ejecutaron integración de
BD ni Docker: no hay cambios de persistencia, contratos o infraestructura. La
validación usa fixtures locales de solo lectura y no accede al despliegue real.
Queda comprobar legibilidad a distancia en la TV física; no se ha desplegado.

## Regresión del ajuste a ocho segundos por página

La paginación y el final de la clasificación comparten tamaño y duración de página.
Los tests unitarios cubren 0, 1, 6, 7, 12, 13, 25 y 32 filas, ambos destinos finales
y los límites de fase. Cuatro casos de navegador recorren 13 y 25 participantes
antes de bracket/premiación; observan los cambios reales del DOM y comprueban
8.000 ms entre páginas y desde la última página hasta la escena siguiente.
También verifican el inicio de la paginación de premios. Se amplía la regresión de
incorporación/recarga a las páginas tercera y quinta y se conservan replay,
correcciones, ráfagas SSE, desconexión y reloj anterior, con movimiento normal/reducido.
La prueba de continuidad mantiene un heartbeat durante la secuencia ampliada.

- `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: correctos.
- `pnpm test`: 235 pruebas correctas en 24 archivos.
- `pnpm exec playwright test --config playwright.tv.config.ts`: 22 casos correctos
  en Chromium.
- `pnpm exec playwright test --config playwright.tv.config.ts tv-playback.spec.ts
  tv-leaderboard.spec.ts --browser webkit`: 12 casos correctos.

Integración de BD, Docker y TV física no se repiten para este ajuste de presentación;
no hay cambios de servidor, persistencia o infraestructura. Sin despliegue.
