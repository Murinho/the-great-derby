# M03 — Refinación de la consola administrativa

Fecha: 2026-12-16. Checkout: `feat/m03-tournament`, con M03 existente y sin cambios
locales al comenzar. Se trabajó en ese mismo checkout. No hubo cambios de API,
servidor, contratos, dominio, esquema, migraciones, dependencias ni lockfile.
No se modificó Notion, desplegó, publicó ni hizo merge.

## Referencias y alcance

Se consultaron AGENTS.md, README, el código y pruebas M02/M03, las decisiones locales
de perfiles y Elo, y las fuentes vivas aprobadas:

- [05 — Administrative Experience](https://app.notion.com/p/43654992a5b08180bf65fafabeeb3b25), sección “Approved M03 admin information architecture and visual refinement”.
- [M03 — Edition & Tournament Management](https://app.notion.com/p/43754992a5b08133b05ffcc5f064694e), incluido el addendum administrativo.
- [02 — Design System & UI Components](https://app.notion.com/p/43654992a5b081868377e2880a5ae7e1).

Las tres referencias visuales en ChatGPT Library devolvieron acceso por login;
no fue posible compararlas directamente. Se aplicaron la especificación escrita,
la paleta semántica y los fallbacks tipográficos existentes. No se implementaron
los conectores incorrectos de imágenes intermedias ni “Último acceso”.

## Resultado

Shell de escritorio con navegación verde, edición/estado persistentes, breadcrumb,
título y logout; menú compacto móvil. Vistas globales Ediciones y Participantes y
cuentas; vistas de edición Resumen, Datos, Inscripciones y Sorteo e inicio. Las URLs
usan `view`, `edition`, `person`, `tab` y `enrollment` sobre `/admin`; recarga y
selección conservan el contexto. No hay destinos de milestones posteriores.

Nueva edición tiene formulario propio. Datos edita el título permitido y muestra
año y reglas fijos. El directorio admite búsqueda por nombre/apodo/número y un solo
acceso por persona a Perfil/Acceso. Nueva persona avanza por identidad, personaje y
acceso; la entrega privada ocurre después de respuesta confirmada y se descarta al
cerrar o perder sesión. Se conservaron lookup y conciliación M02 de altas/reset,
confirmaciones de disponibilidad/reset/revocación y el guardado conjunto de perfil
permanente y edición seleccionada antes del inicio.

Inscripciones usa tabla o tarjetas, modalidades independientes, Elo compacto sin
convertir a Number y un editor por inscripción. Conserva la procedencia validada de
un Elo intacto; un cambio numérico explícito mantiene la semántica de asignación
existente. Retirar está separado y requiere confirmación en borrador. Los cambios
competitivos advierten de invalidación del sorteo. Tras el inicio se bloquea el roster.

Sorteo e inicio muestra vacío útil, cuadros reales y pases directos estructurales,
orden por ronda, confirmación y checklist. En móvil se inspecciona una ronda a la vez.
El inicio nombra la edición y explica congelación y crédito único. La UI respeta
allowedActions y bloquea además el inicio si el listado autoritativo ya informa otra
edición en curso; el servidor conserva la validación final. El orden sigue disponible
cuando lo permite el servidor, incluso después del inicio; no se permite regenerar.

Los comandos M03 conservan UUID, payload, versión, almacenamiento de intención,
comprobante y tratamiento del resultado desconocido. Su recuperación permanece
accesible dentro de los paneles modales. Ningún cambio de estado se presenta como
confirmado antes de una respuesta/recibo o snapshot autoritativo.

## Compatibilidad encontrada durante las pruebas

WebKit enviaba `Origin: null` en las escrituras same-origin bajo el Referrer-Policy
`no-referrer` del documento. El cliente ahora usa `referrerPolicy: strict-origin`
para enviar únicamente el origen como referencia. Se mantienen rechazo de destinos
externos, redirects, cookies same-origin, timeout y ausencia de retries de mutaciones.
No se alteraron CSRF, validación exacta de Origin, permisos ni atributos de cookie.
La política del documento y los endpoints permanecen intactos.

WebKit se verificó sobre un proxy HTTPS local temporal con certificado de prueba;
solo los contextos Playwright ignoraron ese certificado. HTTP localhost no es una
prueba válida de sus cookies Secure. El proxy, certificado y configuración temporal
no forman parte de la aplicación ni de la entrega. Los helpers de prueba admiten
`E2E_ORIGIN` para ejecutar el mismo recorrido con ese origen HTTPS.

## Archivos cambiados

| Archivos                               | Responsabilidad                                                                               |
| -------------------------------------- | --------------------------------------------------------------------------------------------- |
| `apps/web/src/admin.tsx`               | Entrada autenticada de la consola.                                                            |
| `apps/web/src/admin-shell.tsx`         | Navegación, contexto, vistas globales, estados y logout.                                      |
| `apps/web/src/admin-directory.tsx`     | Directorio y paneles de perfil/acceso; conciliación M02 preservada.                           |
| `apps/web/src/admin-edition.tsx`       | Resumen, Datos, Inscripciones y Sorteo e inicio.                                              |
| `apps/web/src/admin-ui.tsx`            | Panel modal con foco y Escape, estados y formato visual de Elo.                               |
| `apps/web/src/tournament.tsx`          | Extraer setup administrativo; reutilizar bracket con navegación por ronda opcional.           |
| `apps/web/src/style.css`               | Shell, superficies, tablas/tarjetas, controles y adaptación móvil.                            |
| `apps/web/src/lib/auth.tsx`            | Reutilizar logout y su recuperación desde el shell.                                           |
| `apps/web/src/lib/http.ts`             | Compatibilidad de Origin en WebKit con referencia limitada al origen.                         |
| `apps/web/src/lib/tournament.ts`       | No abrir SSE para un ID de edición inexistente mientras carga la selección.                   |
| `tests/e2e/admin-helpers.ts`           | Navegación y pasos de formularios para pruebas.                                               |
| `tests/e2e/admin-ui.spec.ts`           | Directorio, foco/teclado, disponibilidad, carga/error, retiro, mobile y capturas.             |
| `tests/e2e/auth.spec.ts`               | Adaptar cobertura M02 al flujo enfocado y a HTTPS de prueba.                                  |
| `tests/e2e/profiles.spec.ts`           | Perfiles conjuntos, conciliación y Elo en las vistas separadas.                               |
| `tests/e2e/tournament.spec.ts`         | Recorrido de seis corredores, orden/invalidación, inicio ambiguo y segunda edición bloqueada. |
| `tests/http-client.test.ts`            | Verificar la política de referencia junto a las restricciones del cliente.                    |
| `README.md`                            | Navegación y enlaces de la consola.                                                           |
| `docs/runbooks/m03-admin-ui-report.md` | Este reporte.                                                                                 |

## Verificación

- `pnpm lint`: verde, sin warnings.
- `pnpm format:check`: verde.
- `pnpm typecheck`: verde.
- `pnpm build`: verde; permanecen dos avisos de anotaciones de Zod/Rollup de la dependencia existente.
- `pnpm test`: 83 pruebas unitarias/propiedades verdes.
- `pnpm test:integration` con TEST_DATABASE_URL dedicada: 38 pruebas verdes.
- `pnpm test:e2e`: 20 pruebas Chromium verdes.
- Mismas 20 pruebas en WebKit sobre HTTPS local: verdes.
- `git diff --check`: verde.

Integración y E2E se ejecutaron secuencialmente sobre la base descartable `derby_test`
de Compose. No se reiniciaron schemas de desarrollo ni se usaron datos reales.

El recorrido verifica crear/seleccionar edición, crear y gestionar persona,
inscribir/editar/retirar, generar cinco duelos reales para seis corredores y sus
pases directos, reordenar, confirmar, invalidar al editar Elo, volver a generar y
confirmar, e iniciar. Se retiene un inicio antes de enviarlo y se comprueba que el
estado aún sea Preparado; después se pierde la respuesta de un inicio confirmado,
se recarga y se recupera el recibo sin repetir la escritura. Se comprueban restricciones
post-start, crédito inicial, otra edición bloqueada, permisos, cosméticos propios,
resets/revocación y recuperación M02/M03, incluido replay histórico sin regresión.

## Revisión visual y accesibilidad

Se inspeccionaron capturas reales de directorio, perfil, roster, vacío de sorteo y
bracket en escritorio y móvil. Comprobaciones de layout a 360, 390, 430, 1280 y
1440 px, nombres largos y texto al 200%, sin desbordamiento de documento. Inputs
con borde de 1 px y outline de 3 px verificados en navegador; selects de al menos
44 px también en WebKit, con appearance controlada. Enter, Escape,
contención de foco, restauración de foco, navegación móvil, estados textuales y
selección de ronda cubiertos por E2E. La entrega privada y la recuperación reciben
foco; no se capturaron pantallas con credenciales.

Capturas locales generadas, ignoradas por Git, en `private/m03-admin-ui-evidence/`:
`chromium/` y `webkit/`. Las suites también generan sus PNG en `test-results/`.
Incluyen `directory-desktop.png`, `profile-390.png`, `profile-1440.png`,
`roster-mobile.png`, `pre-draw-mobile.png`, `pre-draw-desktop.png`,
`bracket-mobile.png` y `bracket-desktop.png`.

## Límites pendientes

Comparación directa con las tres imágenes privadas no disponible por login.
No se probó Safari/iOS en dispositivo físico, VoiceOver ni teclado virtual real;
se verificaron Chromium y WebKit automatizados con viewports móviles. Las fuentes
personalizadas conservan fallbacks; no se incorporaron nuevos archivos tipográficos.
No se repitieron Docker/cloud porque el cambio es frontend y no modifica Dockerfile
ni la configuración del despliegue. El gate cloud continúa separado y sin autorización.

## Corrección de overflow detectado en CI

El CI de la PR falló en la comprobación de texto al 200% a 390 px. Se reprodujo
sobre Linux con Node 26.13.1, Chromium de Playwright 1.66.0 y DejaVu Sans: documento
de 435 px para un viewport de 390 px; además, el panel tenía 525 px de contenido
para 389 px disponibles. En macOS el documento no desbordaba, pero el panel sí:
la comprobación original no medía ese contenedor.

La tabla móvil del directorio ahora permite reflujo de estado/acción sin imponer
anchos mínimos de tabla. El contexto de edición y los chips admiten salto de línea.
El editor de personaje usa tracks con mínimo cero, una columna en móvil y un botón
de restablecimiento que ocupa la fila completa. No se oculta el overflow.

La regresión conserva la aserción del documento y añade scrollWidth/clientWidth del
panel, métricas diagnósticas sin texto de participantes ni secretos, y cobertura al
200% en 360/390/430 px con comprobación adicional del directorio al cerrar el panel.
Archivos de esta corrección: `apps/web/src/style.css`, `tests/e2e/admin-ui.spec.ts`
y este reporte. No se modificó el workflow para omitir o relajar pruebas.

Verificación de esta corrección: fallo reproducido antes del cambio y regresión verde
tras el cambio en Ubuntu 24.04 ARM64 (imagen Playwright v1.66.0-noble), añadiendo
DejaVu Sans como fuente system-ui; Node 26.13.1 y pnpm 10.34.10. La suite completa
`pnpm test:e2e --workers=1` pasó 20/20 en Linux (53.6 s). También pasaron lint,
format:check, typecheck, build y las 83 pruebas unitarias en esa reproducción.
El runner remoto usa Ubuntu 26.04 x64; su nueva ejecución requiere publicar este
cambio. No se ha afirmado que el CI remoto ya esté verde.
La regresión completa también pasó en macOS: 20/20 E2E (23.0 s). Lint,
format:check, typecheck y build locales verdes. `git diff --check` sin errores.
