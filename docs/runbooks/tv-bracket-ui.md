# TV — Árbol completo del torneo

La escena `bracket` presenta ambas mitades hacia una final central. Conserva el
escudo y los recursos existentes, el año de edición y el indicador real de conexión.
Las demás escenas y las reglas competitivas permanecen sin cambios.

## Topología y pases directos

`tv-bracket.ts` utiliza `roundNumber` y `bracketPosition` persistidos. El invariante
`validBracket` exige que cada destino esté en la siguiente ronda, posición
`ceil(position / 2)`, con slot según paridad. Por tanto no se requiere ampliar el
contrato ni conservar slots `winner` después de resolver participantes. La ronda
final determina la capacidad estructural y los títulos; nunca se cuentan las
carreras de una ronda dispersa para elegir su nombre.

Los pases directos utilizan exclusivamente `tournament.byes` y su destino/slot.
Son tarjetas sin ID, resultado ni marca de ganador. El mapper ahora comprueba que
no exista un feeder persistido antes de identificar un pase directo: un ganador
que ocupa un slot de segunda ronda no se convierte en bye tras avanzar.

Las tarjetas y conectores SVG comparten coordenadas y un solo lienzo desplazable.
Hasta 32 slots caben en anchura; el exceso vertical queda dentro del viewport.
Título y encabezados de ronda permanecen fuera. Se centra la final
al montar un sorteo distinto; resultados y reconsultas conservan el desplazamiento.
Durante reconexión se mantiene el último bracket con el aviso existente, sin
montar/desmontar la escena en cada consulta. El toolbar local se oculta en esta
escena pasiva. El campeón requiere edición `completed`, `championships.final` y
su identidad autoritativa. Las marcas de ganador requieren revisión oficial.

Los encabezados de ronda usan 1.35cqw. Los nombres de participantes, incluidos
pases directos y campeón, usan Cinzel como «Camino a la final», a 1.35cqw.
La escena no muestra el resumen de carreras, pases directos y resultados oficiales.

## Verificación

- Unitarias: 142 pruebas; sorteos de 2, 3, 5, 8, 9, 12, 16, 17, 24, 25 y 32.
  N−1 carreras, capacidad/byes, destinos, unicidad, límites geométricos, orden de
  ejecución invertido, posiciones antes/después de resultados y regresión del mapper.
- Integración PostgreSQL: 157 pruebas en la base dedicada y descartable `_test`.
- Navegador aislado: `pnpm exec playwright test --config playwright.tv.config.ts`.
  Cinco pruebas con snapshots interceptados, sin BD: 1920×1080 y 1440×900,
  16/32 slots pendientes y terminados, scroll preservado al reconsultar, SVG y
  tarjetas alineados, sin overflow horizontal ni controles públicos, sorteos
  pequeños/dispersos, cierre oficial, corrección y cuadro sin generar.
- Suite completa de transmisión M07: 12 pruebas Chromium, incluidas las escenas
  existentes, correcciones, recuperación y continuidad administrativa.
- Capturas ficticias inspeccionadas en `docs/evidence/tv-bracket/`.
- Build, lint, formato y typecheck del repositorio.

No se añadieron dependencias ni migraciones. No se publicó ni desplegó.
La adjunción recibida contiene la solicitud textual, sin imagen de la propuesta;
la composición sigue esa descripción y los recursos de la TV existente.
Las capturas automatizadas no sustituyen una comprobación de legibilidad a
la distancia real de la televisión. Los nombres extremos se envuelven hasta tres
líneas y después se recortan visualmente, conservando el texto en el DOM.

## Refinamiento de carreras finalizadas

Las tarjetas `settled` y `locked` usan el mismo gris cálido y texto atenuado del
cuadro participante. Sus cintas y checks pasan a un verde grisáceo, sin sombra.
Los nombres siguen nítidos y los ganadores oficiales conservan su marca. Próximas,
provisionales y pases directos mantienen su presentación; el duelo actual conserva
el contorno dorado. La clase visual depende del estado autoritativo de cada
snapshot, por lo que una corrección también restaura la apariencia correspondiente.

Verificación: build, lint sin avisos, formato, typecheck y 216 pruebas unitarias
correctos. Los ocho escenarios de `playwright.tv.config.ts` pasan, incluyendo
geometría, scroll, cambios en vivo, cierre y corrección; los cinco del bracket se
repitieron tras el ajuste final de CSS. Se inspeccionaron capturas de finalizadas
a 1920×1080 y 1440×900 y una [edición ficticia en curso](../evidence/tv-bracket/8-1920-mixed-muted.png)
con carreras `locked`/`settled`, duelo actual y próximas en el mismo cuadro.
Contraste calculado de nombres: 5.19:1 sobre la superficie finalizada.

No se ejecutaron integración PostgreSQL, suites con backend ni Docker para este
refinamiento de presentación. Sigue pendiente verificar legibilidad a distancia
en una TV física. No se desplegó ni modificó Notion.
