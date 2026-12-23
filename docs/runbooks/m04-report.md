# M04 — Economía, Elo y pronósticos

Nota histórica: el rango y modelo Elo descritos aquí fueron sustituidos para nuevos
cálculos por la [decisión Elo 1.1](../decisions/2026-12-21-elo-base-odds.md).

Implementación local para revisión, 2026-12-17 UTC. Rama
`codex/m04-economy-predictions`; sin commit, publicación, merge ni despliegue.

Se consultaron las fuentes Notion vigentes de M04, API 06.1–06.3, precisión 05.3,
transacciones 05.4, aceptación, apuestas, monedero, Elo y diseño 02/05 antes de editar.
[Milestone capturado](../specifications/43754992a5b081bc8127d5a786bbc957.md).
Notion permanece sin cambios. Las referencias `Downloads/m4-1.png` y `m4-2.png`
fueron inspeccionadas y comparadas con las capturas; sus datos son ilustrativos.

## Entrega

- Siete métodos nuevos: presentar/abrir/cerrar, confirmar apuesta propia/delegada,
  snapshot privado y detalle administrativo. OpenAPI: 35 métodos, 32 paths.
- Se reutilizan Edition FOR UPDATE, autorización bajo bloqueo, READ COMMITTED,
  recibos persistentes, huella canónica, versiones string y SSE posterior al commit.
  Cierre y apuesta no exigen igualdad de versión global; apertura/presentación sí.
- Congelación de perfiles/Elo/probabilidad/cuotas y bloqueo del resultado anterior;
  apuesta, reserva D→C, ledger, actor/consentimiento, auditoría y recibo atómicos.
  Los poderes se derivan de apuestas, con unicidad persistente; P=D+C se conserva.
- Elo puro escala 400/K32, constructor decimal.js aislado con precisión 60,
  probabilidades 30 decimales, ratings 12 y delta simétrico. Cuotas half-up;
  preview BigInt con un único floor. Sin convertir DC/versiones a Number.
  [API de decimal.js consultada](https://mikemcl.github.io/decimal.js/).
- Control de carrera en shell existente, drawer delegado con consentimiento y
  búsqueda por nombre/apodo/ID o código exacto; revisión y comprobante verificable.
  Torneo/Pronosticar/Mi saldo, selección visible, all-in, poderes, preview exacto,
  saldo disponible/reservado/patrimonio e historial privado. Pendiente/desconocido
  conserva intención/UUID; recuperación consulta el recibo. Cierre durante revisión
  bloquea confirmar; sin confirmación optimista.
- DTOs explícitos y lecturas REPEATABLE READ; family/TV no acceden a monederos
  ajenos ni escriben. Sin tablas, migraciones, endpoint de preview ni seed económico.
  No se implementan pagos, liquidación, intentos, rollback ni mutación efectiva de Elo.

## Verificación local

| Comprobación                    | Evidencia                                                                                                                                                                                                 |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Instalación frozen              | Verde                                                                                                                                                                                                     |
| Build, lint, typecheck, formato | Verdes; avisos de anotaciones de terceros en build                                                                                                                                                        |
| Unit/propiedades                | 88 pruebas: ejemplos 180/260/340, floor, enteros de 268 dígitos, conservación/simetría y referencia de 100 dígitos cerca de límites half-up                                                               |
| PostgreSQL/Fastify              | 46 pruebas: contratos estrictos, consentimiento, privacidad, saldo, all-in, selección, restricciones incluyendo voided, replay y conciliación                                                             |
| Conexiones independientes       | 25 propietarios, 25 solicitudes para uno, móvil/admin, ambos órdenes cierre/apuesta y burst concurrente; igualdad wallet/ledger y ausencia de recibos incompletos                                         |
| Límite de reversibilidad        | Fixture de estado settled: presentar conserva reversibilidad; abrir bloquea incluso sin apuestas. No prueba liquidación M05                                                                               |
| E2E anterior Chromium           | 20 pruebas verdes                                                                                                                                                                                         |
| E2E M04 Chromium / WebKit       | Flujo desktop/móvil verde en ambos; pérdida de respuesta y recuperación, cierre durante revisión, consentimiento, saldo privado, nombres largos, selección/foco, 360/390/430 px y zoom 200%, drawer móvil |
| Docker                          | Build y smoke verdes: control/apuesta delegada/reserva/recibo con rol runtime restringido, proceso no root y cierre limpio                                                                                |

Las suites de integración/E2E/Docker se ejecutaron secuencialmente contra la base
local descartable `*_test`. M04 tiene suite separada (`pnpm test:e2e:m04`) porque
ambas suites preparan la misma base; CI la ejecuta después de la regresión.
WebKit usó `E2E_ORIGIN=https://localhost:3443 E2E_BROWSER=webkit`, proxy HTTPS y
certificado temporal, con excepción de certificado únicamente en Playwright.
La aplicación mantiene Secure, HttpOnly, SameSite y comprobaciones de Origin.

## Capturas y diferencias deliberadas

[Control desktop](../evidence/m04/chromium/m04-control-desktop.png),
[panel delegado](../evidence/m04/chromium/m04-delegated-review.png),
[panel móvil](../evidence/m04/chromium/m04-admin-mobile-review.png),
[selección móvil](../evidence/m04/chromium/m04-mobile-selection.png),
[revisión](../evidence/m04/chromium/m04-mobile-review.png),
[saldo](../evidence/m04/chromium/m04-mobile-wallet.png),
[zoom](../evidence/m04/chromium/m04-mobile-zoom.png).
La carpeta hermana `webkit/` conserva las mismas escenas.

Se conservaron personajes SVG y fuentes fallback existentes, sin copiar retratos,
logos decorativos, nombres ni ratings de los mockups. Se mantiene scroll natural
para nombres largos/zoom; no se exige comprimir el formulario en una sola pantalla.
No se descargaron fuentes ni añadieron ilustraciones. El header autenticado elimina
el formulario de acceso repetido y conserva navegación coherente y cierre de sesión.

## Gates pendientes

Revisión humana del diff y de las capturas; CI remota aún no ejecutada. Safari/iOS,
Android físicos, ensayo familiar y TV reales y gate cloud no están verificados.
El test de boundary usa un estado preparado de prueba: M05 deberá verificar su
liquidación y rollback reales. No hay autorización ni ejecución de despliegue/merge.
