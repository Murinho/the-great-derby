# M06 — Recuperación, clasificación y campeonatos

Implementación local en `feat/m06-recovery-leaderboard-championship`, 2026-12-17.
Cambios en el checkout para revisión; sin commit, publicación, merge ni despliegue.
La rama indicada por el organizador prevalece sobre el nombre anterior del encargo.

## Entrega

Ocho métodos nuevos y OpenAPI 0.6.0: 48 métodos / 45 paths. Se reutilizan las 14
tablas, migraciones y pipeline de M05, sin dependencias nuevas. Contratos, guardas,
transiciones, procedimiento de recuperación y límites de la exportación se describen
en [m06-contracts.md](m06-contracts.md).

- Backend: `editions/recovery.ts`, `integrity.ts`, `export.ts`, `statistics.ts`;
  composición en service/routes, extensiones mínimas de race/economy/projections.
- Contratos estrictos compartidos: inputs de pausa/void/rollback, revisiones de
  recuperación, estadísticas, títulos, snapshot final, diagnóstico y exportación.
- Dominio puro: estadísticas, ratios exactos y selección financiera independiente.
- Web: recuperación contextual y confirmaciones con motivo, conciliación/descarga,
  checklist/cierre, clasificación, detalles progresivos y dos campeonatos. Reutiliza
  FocusPanel, shell, personajes y recuperación de intenciones. Navegación móvil
  inferior, objetivos táctiles, layout estrecho/zoom y cantidades exactas completas.
- Tests, script Docker y CI incorporan M06. No se modifica el alcance de M07.

Se leyeron las fuentes enlazadas por el encargo en Notion (incluidas 05.1/05.3–05.6,
06.1–06.3 y 17) y las copias versionadas del repositorio. Se inspeccionaron las tres
imágenes de Visual Proposal de M06, incluida la referencia corregida 2026. Las cifras,
nombres y años de fixtures/capturas son ficticios. Notion permanece sin cambios.
No se incorporan reconocimientos P1 ni umbrales no aprobados.

## Verificación local

Todas las suites con estado se ejecutaron en secuencia sobre `derby_test` descartable.
TEST_DATABASE_URL se pasó explícitamente a integración y Docker; se omite su valor.
Las migraciones se reaplicaron desde cero en esa base por el harness de integración.
No se alteró la base de desarrollo ni se necesitó una migración nueva.

| Comando                                                                  | Resultado                                          |
| ------------------------------------------------------------------------ | -------------------------------------------------- |
| `pnpm install --frozen-lockfile`                                         | Verde; lockfile sin cambios                        |
| `pnpm build`                                                             | Verde; avisos de anotaciones de terceros en Rollup |
| `pnpm lint`                                                              | Verde                                              |
| `pnpm format:check`                                                      | Verde                                              |
| `pnpm typecheck`                                                         | Verde, scripts y tests incluidos                   |
| `pnpm test`                                                              | 94 pruebas verdes                                  |
| `pnpm test:integration` con TEST_DATABASE_URL dedicada                   | 127 pruebas verdes; 36 de M06                      |
| `pnpm test:e2e`                                                          | 20 regresiones verdes en Chromium                  |
| `pnpm test:e2e:m04`                                                      | Flujo anterior verde en Chromium                   |
| `pnpm test:e2e:m05`                                                      | Flujo anterior verde en Chromium                   |
| `pnpm test:e2e:m06`                                                      | Dos flujos verdes en Chromium                      |
| `E2E_ORIGIN=https://localhost:3443 E2E_BROWSER=webkit pnpm test:e2e:m06` | Dos flujos verdes en WebKit/HTTPS                  |
| `docker build -t derby:m06 .`                                            | Verde                                              |
| `pnpm test:docker` con TEST_DATABASE_URL dedicada                        | Verde con rol restringido y proceso no root        |
| `git diff --check`                                                       | Verde                                              |

PostgreSQL independiente: pause/resume conserva timestamps/deadline y rechaza
mutaciones ordinarias; void en scheduled, betting_open, attempt_active y provisional;
refund único, liberación/reutilización del poder, reschedule cerrado y sin reemplazos;
retiro sin apertura y retiro durante recuperación pausada. El forfeit se revierte a
confirmed/reserved cuando sus apuestas pertenecen a esa revisión; los reembolsos de
un void previo se conservan intactos.

Rollback contra apertura, void y confirmación administrativa posterior, y contra cierre
final: ambas órdenes se coordinan determinísticamente con conexiones independientes,
observando esperas reales de locks. Invalida presented/provisional posterior antes de
restaurar el duelo previo. Versiones obsoletas rechazan sin efectos. Diez claves
competidoras, diez requests con la misma clave, recibo invisible para otro admin,
replay después de resettlement/cierre y cero SSE duplicados.

Fallos inyectados en ledger, wallets (después de otro propietario), creación de
revisión, bracket, ratings y antes de completar recibo: comparación integral de las
11 tablas afectadas, abort completo y cero notificaciones. Void y close también se
abortan después de sus efectos al inyectar fallo en la finalización del recibo.

Fixture canónico 05.6: seis participantes, 1000 DC y Elo 1500, intento fallido/retry,
Diego incorrecto rev1 → reversal rev2 → Carlos correcto rev3. Verifica D/C intermedios,
Elo exacto 1484/1516 y restauración 1500, slot M3 B, poderes y efectividad histórica.
Completa los cinco matches con Ana 1200 (1), Carlos 1100 (2), Bruno/Fernando 1000 (3),
Elena 950 (5), Diego 900 (6); Bruno campeón deportivo, Ana financiera, 6150 DC y
reservas cero. Conciliación y export limpios; archivo/perfiles inmutables y segunda
edición sin monedas transferidas.

Títulos: empate compartido, Doble Corona, abstencionista por encima de campeones
financieros elegibles y elegibles con saldo cero. Sin datos porcentuales cuando no
hay denominador; solo efectos válidos en estadísticas, tiempo fiable o null. Los
deltas de compensación se calculan desde su before, sin conservar el delta erróneo.

Seguridad: los ocho métodos rechazan player/family; payloads estrictos y no-store;
proyección familiar sin D/C, selecciones, poderes o ledger ajenos; export por allowlist
sin cuentas/sesiones/credenciales/fingerprints/bodies/metadata libre. GET diagnóstico
no cambia ninguna tabla ni repara; cierre fallido deja estado intacto.

E2E 1: pausa → void → reload → reschedule → resume → físico → rollback con respuesta
perdida → reload/recibo → corregir → resettle → conciliación fallida/cierre bloqueado
→ export → cierre → clasificación/campeones finales y devolución propia. E2E 2:
torneo de cinco corredores con tres byes, void/reschedule, retiro sin apertura,
poder liberado utilizado en otro duelo, físicos sin tiempo medido y ambos títulos
independientes. Se verifican móvil, nombres largos, 200% zoom y un fixture de lectura
con balances de 268 dígitos; este último prueba tipografía, no liquidación económica.

Docker ejecuta los ocho métodos de M06 además de las regresiones de acceso/torneo:
compensación append-only real, poderes restaurados, nueva liquidación, pause/resume,
void/reschedule/retiro sin odds ficticios, diagnóstico, export/cierre y replay después
del cierre. El rol carece de UPDATE/DELETE/TRUNCATE sobre ledger y de CREATE en schema;
se verifica UID no root y apagado limpio. Rol y contenedor temporales se retiran.

## Evidencia visual

Capturas reales en [Chromium](../evidence/m06/chromium/) y
[WebKit](../evidence/m06/webkit/):

- `admin-paused`, `admin-void-confirmation`, `admin-rollback-confirmation`,
  `admin-integrity-failed`, `admin-closure-ready`, `admin-closed`: escritorio y
  variantes `-360`, `-390`, `-430`.
- `participant-refunded-390`, `participant-leaderboard-390`,
  `participant-champions-390`, `leaderboard-zoom`, `leaderboard-huge`.
- `admin-unopened-forfeit`, `admin-two-champions`, `leaderboard-desktop`,
  `leaderboard-mobile`: flujo separado de cinco corredores.

Se inspeccionaron capturas contra las propuestas. Se corrigieron el encabezado
estrecho de cambio de rank, la navegación inferior, los bordes/etiqueta del motivo
(en WebKit) y el desbordamiento al 200% de zoom. El layout de clasificación pasa a
filas apiladas cuando su contenedor es muy estrecho; conserva todos los dígitos.
Las tarjetas de ambos títulos tienen el mismo peso y usan los personajes reales
del catálogo existente. No se incrusta ningún PNG de la propuesta como UI.
Las capturas anteriores de M05 regeneradas al probar se retiraron del diff.

WebKit se probó con un proxy Node HTTPS local temporal, certificado autofirmado y
APP_ORIGIN exacto; solo Playwright ignora ese certificado de ensayo. Cookies siguen
Secure/HttpOnly/SameSite y prefijo __Host-. Proxy, certificado y clave se eliminan al
terminar. No se cambia el volumen, configuración de red ni recursos remotos.

## Gates separados y límites

Pendientes externos: revisión humana del diff y capturas, CI remota después de
publicar la rama, Safari/iPhone/Android físicos, ensayo familiar y TV reales,
y backup completo/restore validado en otra base. No se afirma producción lista
ni ausencia universal de defectos a partir de las pruebas locales.

Cloud sigue sin autorización ni ejecución. No se modificó Notion, contrató recursos,
publicó, fusionó ni avanzó a M07. La exportación lógica no sustituye el paquete de
respaldo PostgreSQL ni restaura automáticamente datos. La historia cerrada no tiene
una vía de edición competitiva por API.

## Seguimiento CI — recuperación de lecturas

Se reprodujo el timeout de `admin-ui.spec.ts` al forzar un evento `online` después
de retirar el mock de fallo y antes del clic en «Reconsultar directorio»: el
refetch automático recuperaba la tabla y retiraba el botón antes de que Playwright
pudiera pulsarlo. El mismo intervalo existía en «Reconsultar edición».

La inyección de fallo ahora se mantiene hasta observar el clic real mediante un
listener de captura en el documento de prueba, anterior al handler React. Solo
entonces el interceptor permite la lectura real. Los mocks se retiran después de
verificar la recuperación. El test fuerza además un refetch de fondo mientras el
fallo sigue activo y comprueba que el error persiste y no aparece la tabla.
Se aislaron los años ficticios por repeatEachIndex para repetir este caso sobre la
misma base de pruebas. No cambia el código de aplicación ni los timeouts.

Verificación local: el caso corregido pasó diez veces consecutivas con
`pnpm test:e2e --workers=1 --grep 'loading and rejected reads' --repeat-each=10`.
La suite completa también pasó: `CI=true pnpm test:e2e --workers=1`, 20/20
pruebas en 58 s. También pasaron build, lint, format:check, typecheck y las 94
pruebas unitarias. El resultado remoto requiere volver a ejecutar CI con este cambio.
