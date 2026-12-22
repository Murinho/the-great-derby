# Tarjeta del último ganador

Actualización: la [corrección de límites de Elo](elo-display-boundaries.md)
muestra únicamente el rating resultante. La descripción
y evidencia siguientes corresponden a la presentación inicial.

Verificación local: 2026-12-21 UTC. La tarjeta oficial muestra solo
el personaje existente, «Último ganador», nombre y cambio entero de Elo. Conserva
el panel provisional de revisión y los estados pendientes de pronósticos.

La selección usa la mayor `revisionId` efectiva en duelos `settled`/`locked` del
snapshot autorizado, independientemente del orden del bracket. Nombre, personaje
y ratings proceden del mismo resultado congelado; nunca del rating actual.
La resta fija de 12 decimales usa bigint y redondeo half-up únicamente al presentar,
con `+`, `−` y `0 ELO` sin cero negativo. No cambia persistencia, contratos,
liquidación, cálculo Elo, bracket ni sincronización.

No se conserva un ganador en estado local. Una reversión excluye esa revisión;
la corrección se presenta al reconsultar el snapshot mediante SSE/recuperación.
Sin resultado o datos requeridos se omite la tarjeta, como el bloque anterior
sin resultado. Esto incluye retiros cuyos ratings posteriores son nulos en el
contrato actual: no se inventa un delta cero ni se mezcla con otra carrera.
El personaje conserva el fallback existente del catálogo.

Verificación local:

- `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: correctos.
- `pnpm test`: 129 pruebas correctas; incluye precisión, fronteras de redondeo,
  ambos signos, cero, lado ganador, orden de revisiones y datos incompletos.
- `pnpm test:e2e:m05`: 2 pruebas correctas en Chromium, incluida liquidación real.
- `pnpm test:e2e:m06`: 2 pruebas correctas en Chromium, incluida retirada por
  rollback y ganador corregido mediante SSE en una sesión participante abierta.
- Tras el ajuste final de salvia, repetida la prueba aislada `latest-winner.spec.ts`:
  correcta. Inspección visual a 320/360/390/430/1280/1440 px, nombres sin espacios,
  delta grande y zoom 200 % a 640 px; sin desbordamiento horizontal.
- Renderizado aislado con personaje ausente: idéntico al fallback predeterminado.
- Contraste del texto verde: 11.76:1 sobre marfil y 9.63:1 sobre salvia.

Capturas con datos ficticios exclusivos de pruebas:
[escritorio](../evidence/latest-winner/latest-winner-1440.png),
[móvil](../evidence/latest-winner/latest-winner-320.png) y
[nombre largo](../evidence/latest-winner/latest-winner-long-320.png).
Las capturas históricas M05/M06 se conservan sin cambios.

No se ejecutaron WebKit, integración completa ni Docker: esta entrega modifica
solo presentación y mapeo web; no cambia servidor ni esquema. Sin despliegue.
