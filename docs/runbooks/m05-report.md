# M05 — Carrera y liquidación

Entrega local implementada y verificada para revisión, 2026-12-17. Rama `feat/m05-race-settlement`, creada
sobre `origin/main` e3ec77d (M04 fusionado). Sin publicación, merge ni despliegue.

## Implementación

Cinco rutas nuevas de intentos, repetición, provisional físico/retiro y confirmación
oficial. [Contratos](m05-contracts.md), Zod compartido y OpenAPI 0.5.0 (40 métodos,
37 paths). Sin migraciones, dependencias ni tablas nuevas; se conservan las 14 aprobadas.
Se consultó [M05 y sus dos tableros](../specifications/43754992a5b0815b84afe50dbe9c7057.md),
reglas físicas/lifecycle/pronósticos/poderes, API 06.1–06.3, datos 05.1/05.3/05.4,
aceptación y diseño público/admin. Notion permanece sin cambios.

Se reutiliza el pipeline Edition FOR UPDATE primero → autorización bajo lock →
recibo autorizado antes de guardas → versión exacta → efectos/recibo en READ COMMITTED
→ commit → SSE. Las lecturas compuestas siguen en REPEATABLE READ. Los intentos
persisten countdown/inicio/deadline; la fase se deriva, sin ticks ni adjudicación por
reloj. El reloj inyectable permite probar fronteras sin sleeps de 120 segundos.

Confirmar aplica en una transacción revisión efectiva, apuestas confirmed del duelo,
ledger append-only, wallets, poder derivado, Elo simultáneo, avance, rankings before/after,
broadcast ligado a revisión, auditoría, versiones y recibo. No segundo débito del stake
ni pago manual posterior. BigInt para DC/cuotas/versiones y Decimal existente para Elo.
Retiro devuelve A y libera poderes sin Elo; sin apertura congela identidad/rating sin
inventar momios, tiempo, apertura o intento. Auditoría conserva el motivo vigente del
provisional incluso tras editarlo. Un siguiente retiro sin apertura bloquea el resultado
anterior dentro de su liquidación; presentar el siguiente lo conserva reversible.

UI española por etapa, revisión explícita y corrección anterior a confirmar. Reutiliza
shell, tokens, personajes SVG, FocusPanel, navegación y recuperación de intenciones de
M04. Ganado/perdido/devuelto muestran retorno y neto exactos; sin pronóstico y no
apostador conservan estados neutrales. Ranking por P=D+C, empates de competición,
elegibilidad derivada, sin D/C, elecciones o ledger ajenos en la proyección pública.
Resultado e identidad congelada no cambian por cosméticos posteriores.

## Verificación local

Las suites con estado compartido se ejecutaron **en secuencia**, exclusivamente sobre
`derby_test` local descartable en puerto 5433. Los comandos de integración/Docker se
invocaron con TEST_DATABASE_URL explícita; se omite su valor en este reporte.

| Comando                                                                  | Resultado final                                    |
| ------------------------------------------------------------------------ | -------------------------------------------------- |
| `pnpm install --frozen-lockfile`                                         | Verde; sin cambios de dependencias/lockfile        |
| `pnpm build`                                                             | Verde; avisos de anotaciones de terceros en Rollup |
| `pnpm lint`                                                              | Verde, sin avisos propios                          |
| `pnpm format:check`                                                      | Verde                                              |
| `pnpm typecheck`                                                         | Verde, incluidos scripts/tests                     |
| `pnpm test`                                                              | 91 pruebas verdes                                  |
| `pnpm test:integration` con TEST_DATABASE_URL dedicada                   | 91 pruebas verdes (45 de M05)                      |
| `pnpm test:e2e`                                                          | 20 regresiones verdes en Chromium                  |
| `pnpm test:e2e:m04`                                                      | Flujo anterior verde en Chromium                   |
| `pnpm test:e2e:m05`                                                      | Flujo M05 completo verde en Chromium               |
| `E2E_ORIGIN=https://localhost:3443 E2E_BROWSER=webkit pnpm test:e2e:m05` | Flujo M05 completo verde en WebKit / HTTPS         |
| `docker build -t derby:m05 .`                                            | Verde                                              |
| `pnpm test:docker` con TEST_DATABASE_URL dedicada                        | Verde con rol restringido                          |

PostgreSQL: fronteras antes/en/después de startsAt, deadline 120 s y reinicio de servicio;
10 starts concurrentes; siete motivos de repetición sin efectos económicos/Elo; captura
tardía a 119 s; corrección sin pago; físicos/retiros; ejemplos 180/260/340 y 4/6/7,
all-in y NUMERIC enorme; conciliación D/C/ledger/reservas; Elo 1516/1484; destino real;
diez liquidaciones con claves distintas, diez con la misma clave y dos administradores;
rechazo de winner/attempt/revision/version obsoletos; fallos inyectados en nueve tablas
con comparación integral del estado y cero notificaciones abortadas. Incluye bloqueo
al abrir el siguiente sin apuestas y al liquidarlo por retiro sin apertura, apuestas
históricamente devueltas intactas, empates 1/2/2/4 y no apostador sin datos financieros.
Los fixtures históricos de devolución no implementan ni validan endpoints de void/rollback.

E2E: presentar → abrir → propio/delegado → cerrar → countdown → empate/repetición →
provisional → editar → confirmar con respuesta perdida → refresh/recibo → ganador,
perdedor, devolución, sin apuesta. Final sin apuestas, timeout por timestamps de fixture,
sin ganador automático, recarga conservando deadline, cambio externo mientras se edita
obliga nueva revisión y captura tardía fiable. La final espera cierre; no ofrece carrera
inexistente ni implementa cierre de edición. Docker comprueba reembolso y replay con
rol sin UPDATE/DELETE/TRUNCATE del ledger, usuario no root y cierre limpio.

WebKit usa proxy Node HTTPS temporal en 3443 hacia 3100 y certificado autofirmado fuera
del repositorio. Solo Playwright ignora el certificado de ensayo; se conservan cookies
Secure/HttpOnly/SameSite, prefijo __Host- y validación exacta de Origin. El proxy y su
clave se retiran al terminar. La suite está registrada en package.json/CI y excluida
del runner unitario. CI remota no se ejecutó desde este checkout.

## Evidencia visual

Capturas reales en [Chromium](../evidence/m05/chromium/) y
[WebKit](../evidence/m05/webkit/):

- `admin-ready`, `admin-racing`, `admin-review`, `admin-settled`: desktop 1440×900 y
  variantes `-360`, `-390`, `-430` para móvil.
- `admin-countdown`, `admin-retry`, `admin-mobile-entry` (foco/radios), `admin-timeout`
  y `admin-final-waiting`.
- `participant-running`, `participant-provisional`, `participant-won`,
  `participant-lost`, `participant-refunded`, `participant-no-bet`.
- `balance-360/390/430`, `balance-zoom` al 200% y `participant-huge` (fixture de lectura
  de 268 dígitos para tipografía; liquidación enorme se prueba aparte en PG).

Se inspeccionaron capturas renderizadas contra ambos tableros y se corrigieron jerarquía,
altura del bloque operativo, resultado enterrado tras el bracket, radios móviles,
color provisional y nombres partidos verticalmente al ampliar. Se mantiene el shell y
los personajes SVG existentes en vez de sustituirlos por retratos de la propuesta.
Fuentes fallback existentes; sin descargar tipografías/assets. Se conserva scroll natural
para nombres largos/zoom y clasificación completa; no se comprimen en una sola pantalla.
Las consecuencias pendientes usan bullets neutrales. No hay animación de posiciones,
pagos optimistas o controles anticipados de M06/M07.

## Handoff y gates separados

M06 recibe revisiones únicas efectivas con número/ID distintos, rankings históricos con
schemaVersion, ratings exactos previos en matches y posteriores en revisión, perfiles
congelados, destino del bracket y movimientos append-only por bet/revision/operation.
El DTO privado referencia revisión en ledger; admin identifica la última revisión
settled, pero rollbackEligibility.allowed sigue false porque el comando no existe.
Rollback compensatorio, void oficial, reschedule, pausa/resume y cierre final siguen
sin implementar. No se afirma haber probado esos endpoints.

Pendientes externos: revisión humana del diff/capturas, CI remota, Safari/iPhone y
Android físicos, ensayo familiar y TV reales. Cloud sigue siendo un gate separado sin
autorización ni ejecución. No hay cambios en Notion, gastos, servicios ni despliegue.
