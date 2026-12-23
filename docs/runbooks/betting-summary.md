# Apuestas: espera y resumen de carrera

Implementación local del 2026-12-21. Solo cambia la pestaña participante de
apuestas. Espera centrada y tarjetas compartidas de acierto, sin acierto,
abstención y devolución oficial; marfil, salvia y terracota según la referencia.
El importe principal muestra el neto, con signo explícito y sin cero negativo.
No hay importes ficticios en la abstención, ni poderes ×1.

## Selección y sincronización

`bettingView` ordena por `roundNumber` y `order`, y elige primero la última carrera
que superó preparación/presentación. La etiqueta «Carrera N» deriva de esa
secuencia, no del identificador persistido. No busca la última apuesta del jugador.
Una carrera nueva abierta, cerrada, provisional, repetida o anulada impide volver
al resumen anterior. Prepararla o presentarla conserva el resumen elegible.

El resumen exige una revisión efectiva en `settled`/`locked`, misma edición y
`stateVersion` pública/privada, y apuesta liquidada con importe y revisión cuando
existe. Ganadas/perdidas deben corresponder a la revisión efectiva. Una devolución
oficial anterior sigue siendo válida tras resolver ese mismo duelo posteriormente.
La ausencia en `betHistory` completo solo establece abstención con versiones
compatibles. La selección no depende de almacenamiento ni de haber visto la tarjeta.

Se reutilizan los snapshots, consultas y SSE existentes. Durante lecturas
incompatibles se muestra «Actualizando pronóstico…». El formulario activo permanece
montado y oculto durante esa conciliación, conservando el borrador sin presentar
datos financieros mezclados. Carga y errores siguen el tratamiento existente.
El cambio de edición conserva el aislamiento existente por clave de consulta.

Los importes proceden de `BetDTO`: `amount` es la apuesta original y `payout` el
retorno total. El neto reutiliza `predictionNet` (retorno menos apuesta), con
`bigint`; el formato DC existente se comparte en `lib/coins.ts`. El distintivo usa
el resultado liquidado, no el signo del neto. No se recalculan cuotas, poderes,
pagos, saldos ni resultados.

Sin ganador efectivo tras una anulación se conserva la presentación neutral
existente. Una reversión retira el resumen hasta una nueva liquidación elegible.
Al completar el torneo se conserva el último resumen y se comunica el cierre;
sin resultado elegible se muestra una tarjeta neutral de torneo terminado.
La tira de espera solo aparece si quedan carreras, o como mensaje de cierre.

## Archivos

- `apps/web/src/predictions.tsx`: integra la decisión y conserva el formulario.
- `apps/web/src/betting-summary.tsx` y `.css`: estructura y estilos compartidos.
- `apps/web/src/lib/betting-view.ts`: selección pura del estado visible.
- `apps/web/src/lib/coins.ts`: formateador existente extraído para reutilizarlo.
- `tests/betting-view.test.ts`, `tests/fixtures/betting-summary.ts` y
  `tests/e2e/betting-summary.spec.ts`: selección, rendering, SSE y responsive.
- Pruebas M04 de confirmación/conciliación y prueba M05 provisional: expectativas
  adaptadas al resumen y a la exigencia de lecturas compatibles.

## Verificación y evidencia

- Build, lint, formato y tipos: correctos.
- Unitarias: 184 correctas, incluidas 10 pruebas nuevas de selección.
- Chromium: seis escenarios nuevos correctos; incluye espera, liquidación,
  poderes sin reaplicar, neto cero, abstención de la última carrera pese a apostar
  antes, preparación/apertura/cierre, sustitución, recarga, regreso a la pestaña,
  rollback, cierre, devolución/reprogramación/retiro y cambio de edición con
  lectura privada pendiente. Comprueba también la conservación del borrador.
- M04: cuatro pruebas correctas; M05 y M06: dos pruebas correctas cada una.
- Suite general: última ejecución con `--timeout=60000`: 32 correctas y un timeout
  en el escenario largo de preparación M03 (`tournament.spec.ts:38`). También
  agotó 30 s en la ejecución normal y al repetirlo en serie. La suite general
  no está completamente verde; este fallo queda pendiente de diagnóstico.
- Inspección de los estados renderizados en Chromium. Comprobación automática
  sin desbordamiento a 320/360/390/430/1280 px, nombres largos sin espacios,
  cantidades de 101 dígitos y zoom 200 % a 640 px. SVG decorativos ocultos a
  accesibilidad, etiquetas textuales y ausencia de animaciones nuevas.

Capturas con datos ficticios aislados de presentación, nunca persistidos:
[espera](../evidence/betting-summary/waiting-320.png),
[acierto](../evidence/betting-summary/won-390.png),
[sin acierto](../evidence/betting-summary/lost-390.png),
[sin apuesta](../evidence/betting-summary/no-bet-390.png),
[cantidades y nombres largos](../evidence/betting-summary/won-long-320.png) y
[texto ampliado](../evidence/betting-summary/large-text.png).

Sin cambios de servidor, contratos, esquema, reglas competitivas, admin o TV.
No se ejecutaron WebKit, dispositivos físicos, integración completa ni Docker:
esta entrega solo modifica presentación web. Sin despliegue ni cambios en Notion.
