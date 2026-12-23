# Participantes — roster compacto

El bloque de Torneo usa la colección `EditionSnapshot.participants` sin filtrar
ni reordenar. El contador se deriva de esa misma colección. Se conservan la consulta,
los estados de carga/error y la reconciliación SSE existentes.

`displayName` sigue siendo el nombre principal; `nickname` es secundario cuando no
está vacío ni repite el nombre. Las modalidades usan `canRace` y `canBet` con las
etiquetas existentes. La tarjeta propia compara `id` con el `participantId` de la
sesión de cuenta. Familia y cuentas ausentes de la colección no resaltan tarjetas.

El Elo usa `rating`, validado con el contrato existente y redondeado para presentación
mediante aritmética entera exacta; cero es válido, ausencia/invalidez muestra «—».
No cambia la precisión persistida ni los cálculos competitivos.

Los avatares reutilizan `CharacterPreview`, incluido su fallback de catálogo, dentro
de un círculo decorativo de 52 px. El contrato actual no contiene fuente de imagen
estática: no se incorporan campos, cargas ni servicios externos. El contenedor incluye
estilos de recorte centrado para una futura imagen; no hay ruta de carga de imágenes
que probar en esta entrega. Los demás consumidores de `CharacterPreview` no cambian.

En móvil hay una tarjeta por fila; escritorio conserva una distribución en rejilla.
Las tarjetas crecen con el texto. Sus estilos están limitados al nuevo componente.
No se recibió una imagen de mockup accesible junto al texto adjunto; se siguieron
las indicaciones visuales escritas y los tokens de la aplicación.

## Verificación local

- `pnpm install --frozen-lockfile`, build, lint, format:check y typecheck correctos.
- `pnpm test`: 169 pruebas correctas, incluidos 15 casos de formato de Elo.
- `pnpm test:integration`: 157 pruebas correctas sobre la base local descartable
  dedicada a pruebas.
- `pnpm exec playwright test --config playwright.participant-roster.config.ts`:
  5 escenarios correctos a 320/375/390/430/1200 px, también con texto al 200 %.
  Comprueban roles mixtos, apodo opcional/repetido, nombres largos y sin espacios,
  identidad por ID, ausencia de usuario propio, Elo cero/ausente/redondeado,
  avatares decorativos, geometría sin solapamientos y lista vacía tras actualización.
  Repetidos con `--browser=webkit`: los cinco escenarios también correctos.
- `pnpm exec playwright test --config playwright.participant-bracket.config.ts`:
  10 escenarios correctos de regresión del bracket existente.
- `docker build -t derby:participant-roster .`: correcto.
- `pnpm test:e2e`: 20 escenarios correctos y un fallo previo ajeno al roster:
  `tests/e2e/tournament.spec.ts:298` busca cinco elementos `.match` en la vista
  participante. El bracket ya usaba `ParticipantBracket` antes de este cambio y
  sus tarjetas no tienen esa clase. Su suite específica pasa los diez escenarios;
  no se modifica el bracket ni ese selector antiguo en esta entrega.

Capturas con datos ficticios aislados (no importados por la aplicación):
[320 px](../evidence/participant-roster/320.png),
[390 px](../evidence/participant-roster/390.png),
[430 px con texto grande](../evidence/participant-roster/430-large-text.png),
[escritorio](../evidence/participant-roster/1200.png) y
[lista vacía](../evidence/participant-roster/390-empty.png).
