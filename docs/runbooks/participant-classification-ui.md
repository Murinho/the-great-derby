# Tabla del participante — diseño aprobado

La pestaña Tabla presenta la clasificación y las seis estadísticas personales en
las tarjetas crema de la referencia aprobada. Muestra el masthead compartido con
el título «Gran Derby Navideño», conserva el selector de edición y el banner «Tu posición»
dentro de la tabla. La condición de campeonatos sigue siendo
`edition.status === "completed"`; aparecen antes de la clasificación.

La tabla compartida activa esta presentación mediante `participantView`. Admin
conserva su presentación anterior y TV sigue usando su propio renderer. El CSS se
limita a las clases del participante; navegación, consulta privada y suscripción
SSE conservan su comportamiento. No hay endpoints, dependencias ni cálculos nuevos.

El ranking, patrimonio, delta y estadísticas provienen del mismo snapshot que
antes. Se conservan posiciones compartidas, identificación por `participantId`,
formato entero con BigInt, porcentajes del servidor y el fallback del catálogo de
personajes. Las medallas dependen del rango recibido, incluidos empates. La nueva
etiqueta «Retorno de Inversión» presenta el mismo campo `roi`.

Las seis estadísticas son visibles sin desplegables. La cuadrícula tiene dos
columnas y pasa a una por debajo de 360 px. El estado provisional/final se presenta
como nota compacta. Sin fila propia, el banner indica posición no disponible y no
se inventan estadísticas. La tabla vacía mantiene su explicación y los fallos
conservan los mensajes y último estado legible existentes.

## Verificación local

- `pnpm build`: correcto. Vite informa dos advertencias de anotaciones de la
  dependencia Zod; el build termina correctamente.
- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: correctos.
- `pnpm test`: 185 pruebas correctas en 18 archivos.
- `pnpm test:e2e:participant`: 36 escenarios correctos en Chromium, sin base de datos.
- Repetición final de Tabla y navegación: 5 escenarios correctos con
  `pnpm exec playwright test --config playwright.participant-design.config.ts participant-classification.spec.ts participant-navigation.spec.ts`.

Las pruebas cubren 320/375/390/430 px, empates 1/2/2/4, nombres duplicados y de 80
caracteres, balances de 81 dígitos, beneficio positivo/negativo/cero, métricas sin
historia, fila propia ausente, tabla vacía, fallos de actualización, selección por
ID, foco de navegación y sustitución de valores tras invalidaciones SSE. La suite
de navegación verifica carga, cambio de edición y campeonatos solo tras el cierre,
en orden anterior a la clasificación y estadísticas. Se comprueba que el final del
contenido puede desplazarse por encima de la navegación fija.

Se inspeccionaron visualmente las capturas de Chromium en los cuatro anchos.
Las imágenes son fixtures ficticios aislados, nunca datos de una edición real.
Evidencia en [participant-classification](../evidence/participant-classification/):
composiciones completas, captura inferior a 390 px y caso extremo a 320 px.

No se ejecutaron integración PostgreSQL ni suites que reinicializan bases, ya que
el cambio es de presentación y usa las mismas consultas y contratos. Queda
pendiente verificación en teléfono físico/WebKit; SSE se comprobó mediante eventos
de navegador y respuestas API controladas, sin una edición real.
