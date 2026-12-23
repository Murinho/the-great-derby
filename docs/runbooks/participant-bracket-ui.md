# Cuadro participante — 2026-12-21

Vista vertical espejada según la propuesta aprobada: zona A hacia abajo, zona B
hacia arriba y una final central. Superficies crema, oro discreto y recorrido en
borgoña. Solo cambia la presentación del cuadro participante/familiar; el cuadro
administrativo y la experiencia TV conservan su implementación.

La topología reutiliza `tvBracketLayout`: posiciones persistidas por ronda,
relaciones padre/slot validadas por el servidor y byes explícitos del snapshot.
No se regenera el sorteo ni se ordena por resultados, nombres u orden de ejecución.
El nivel máximo determina las etapas aunque la primera ronda sea dispersa.
Los pases directos reservan una tarjeta y conexión sin crear carrera, ID o victoria.
Para dos participantes solo existe la final. No cambian contratos, límites ni reglas.

El canvas tiene anchura fija derivada de la capacidad, tarjetas de 184 px
(final de 260 px) y nombres de 14 px. El desbordamiento horizontal está dentro
del componente; la altura completa participa del scroll normal de la página.
Etiquetas, conexiones y tarjetas comparten coordenadas. El centrado inicial solo
se repite cuando cambia la edición o la estructura, nunca por un resultado.
Las actualizaciones conservan el desplazamiento horizontal; el anclaje nativo del
navegador conserva el contenido visible si cambia la altura del panel previo de
último ganador. No hay drag, zoom ni handlers que intercepten gestos táctiles.

«Mi recorrido» alterna `aria-pressed`, conserva todas las carreras y distingue
conexiones confirmadas continuas de posibles discontinuas. Una derrota oficial
termina la ruta posible. Los byes sí cuentan como avance confirmado. No se
insertan participantes en slots futuros. Sin recorrido, el control se deshabilita
con explicación. «Ver final» centra ambos ejes, enfoca la final sin scroll adicional
y respeta movimiento reducido. El detalle reutiliza FocusPanel: nombres completos,
estado y resultado vigente, cierre con Escape y restauración de foco. También
permite consultar el nombre completo de un pase directo.

El campeón exige edición `completed`, championships.final y campeón deportivo
autoritativo; un ganador de final previo al cierre no anuncia el campeonato.
Los indicadores oficiales requieren revisionId. Detalle, ganador y recorrido se
recalculan desde cada snapshot, incluidas correcciones. Se mantienen las consultas,
SSE, mensajes de carga/reconexión y ausencia de sorteo existentes.

## Verificación local

- `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`: correctos.
- `pnpm test`: 154 pruebas, incluidas 12 nuevas de topología/recorrido.
- Fixtures de 2, 3, 5, 8, 9, 12, 16, 17, 24, 25 y 32 participantes: N−1
  carreras, byes capacidad−N, participantes iniciales únicos, relaciones feeder,
  etapas, final centrada y posiciones iguales antes/después de liquidar.
- `pnpm exec playwright test --config playwright.participant-bracket.config.ts`:
  10 escenarios Chromium correctos para 16/25 participantes a 320/375/390/430/1200 px.
  Cubren desbordamiento de página, centrado inicial, conectores renderizados,
  scroll vertical nativo, ambos ejes de «Ver final», teclado, detalles/nombres
  largos, toggle, SSE sin remount/recentrado, cierre oficial y corrección.
- `pnpm exec playwright test --config playwright.tv.config.ts`: 5 regresiones TV
  correctas, incluidos cuadros pequeños y dispersos.
- Capturas pendientes/finalizadas inspeccionadas a 390 px y evidencia adicional
  a 1200 px en [participant-bracket](../evidence/participant-bracket/).

Sin nuevas dependencias. No se ejecutaron integración PostgreSQL, suites completas
con backend ni Docker: este cambio solo presenta los contratos existentes, sin
escrituras ni modificaciones de servidor/dominio. Las pruebas de navegador usan
fixtures aisladas; queda pendiente la comprobación manual de gestos diagonales en
un teléfono físico y de otros motores de navegador. No se desplegó ni modificó Notion.
