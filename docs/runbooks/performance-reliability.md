# Ensayo local de rendimiento y fiabilidad

Fecha: 2026-12-23. Base: `10a359645efb1d78638df22b6a6b2605e24e9279`;
candidato: diff de esta entrega. PostgreSQL sigue siendo autoritativo. El propietario
informa despliegue en Render y costes aproximados de USD 25 web + USD 19 BD/mes;
las menciones históricas a cloud pendiente en README no describen ese despliegue.
No se accedió a producción ni se modificaron infraestructura, configuración o Notion.

## Modelo de peticiones y consultas inspeccionado

| Camino                                        | Trabajo actual y consistencia                                                                                                                                                                                                                                                                 |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Participante `GET /api/editions/:id/snapshot` | REPEATABLE READ read-only: sesión/inscripción, edición, roster, bracket/fotos, versiones, intentos/revisiones, ranking y estadísticas. No consulta un endpoint de ranking independiente.                                                                                                      |
| Privado `GET /api/editions/:id/me`            | Misma autorización/snapshot; wallet, apuestas con contexto congelado, poderes, ledger completo con acumulado exacto, estadísticas. Continúa montado en todas las pestañas para notificar cambios de saldo.                                                                                    |
| Admin `GET /api/admin/editions/:id/snapshot`  | Estado público, acciones, apuestas activas, elegibilidad de recuperación, escena. **Ejecuta conciliación completa durante `in_progress`**, aun en vistas sin diagnóstico explícito.                                                                                                           |
| Diagnóstico y exportación admin               | Conciliación explícita repite el chequeo completo; exportación compone estadísticas, bracket, wallets/ledger/revisiones/auditoría y conciliación. Solo bajo demanda.                                                                                                                          |
| TV `GET /api/editions/:id/broadcast`          | Construye snapshot público y escena persistida en la misma transacción; incluye elegibilidad/presentación. Admin solo observa esta consulta mientras Transmisión está montada.                                                                                                                |
| Fotos                                         | Multipart ≤5 MiB, ≤24 MP, un procesamiento activo, sharp concurrency=1/cache desactivada. Normaliza JPEG ≤1024² fuera de la transacción competitiva; fsync/archivo y referencias coordinados. Lecturas autenticadas `private, no-store`; no se añadió cache compartida.                       |
| Audio                                         | Hasta 20 pistas de 20 MiB por edición en PostgreSQL; listado sin bytes cada 10 s en TV/Transmisión. GET/HEAD con rangos, lectura de substring; multipart acotado pero buffer completo. Consultas binarias conservan los límites específicos 15 s servidor/20 s cliente PG; HTTP subida 5 min. |

`EditionService.command` realiza preautorización de lectura y luego READ COMMITTED,
bloquea Edition primero, revalida cuenta/sesión/pertenencia, reserva intención
persistente y aplica efectos/recibo/auditoría atómicos. Inicio valida roster/bracket y
acredita una sola vez; apuesta reserva wallet/poder; abrir congela cuotas y bloquea
reversión previa; cierre de apuestas es irreversible. Intento/provisional/liquidación
conservan timestamps, Elo exacto, revisiones, ledger y avance. Pausa/reanudación,
reversión compensatoria y cierre usan la misma puerta transaccional. La finalización
construye el snapshot necesario para broadcast dentro de la transacción. SSE se
publica después de resolver el COMMIT; replay de intención devuelve el recibo original.
No se cambiaron estas garantías ni los chequeos de integridad.

Un único `pg.Pool` por proceso runtime, máximo 5, adquisición/query/statement 1 s
(salvo las consultas binarias de audio descritas). Los helpers liberan cliente en
`finally` tras COMMIT/ROLLBACK; un HTTP abortado no cancela automáticamente SQL,
que termina bajo sus límites y libera el cliente. SIGINT/SIGTERM cierran primero
streams y Fastify, después el pool. No se añadió pool ni se ajustaron timeouts.
`/health/live` no consulta BD; `/health/ready` hace un probe de esquema sin filas,
con presupuesto 1.5 s. El healthcheck Docker usa live cada 30 s; el blueprint usa ready.

## Sincronización y actividad del navegador

TanStack Query comparte keys por identidad/edición/rol; `staleTime=15 s`, lecturas
sin retry automático, focus/reconnect y reconsulta explícita al foreground. El
controlador SSE conserva máximas versiones BigInt, coalesce microtareas y conserva
una actualización recibida durante una lectura. Un cambio invalida consultas
activas de esa edición; admin también invalida directorio. La confirmación de
mutación invalida ediciones/edición/directorio y puede coincidir con SSE; se conserva
la coalescencia existente. No se introdujo otro mecanismo de debounce/cache.

Participante transfiere la propiedad SSE entre Torneo y el workspace al cambiar de
pestaña; se observó **un stream simultáneo**, con reaperturas durante navegación.
Admin y TV tienen uno cada uno. Cierre de sesión/edición, unmount y revocación
limpian propietarios y consultas privadas. SSE no retiene cliente PG: heartbeat cada
15 s ejecuta transacción corta que revalida sesión y lee versiones; el inicial se
repite tras instalar listener para cubrir un commit entre autorización y suscripción.
Heartbeat con versiones iguales no invalida JSON. EventSource reconecta nativamente
con retry de 2 s, sin bucle adicional. Tras 30 s sin heartbeat/conexión, fallback de
2 s durante edición activa; las lecturas montadas pueden continuar con tab oculto.
El intervalo de música no solicita background polling explícito. No se cambió la
revalidación ni el bloqueo inmediato de controles sin estado fresco.

## Hallazgos y cambios

| Prioridad / evidencia                                                                                    | Camino                                                             | Cambio / beneficio                                                                                                                                                              | Riesgo                                                                                      |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Alta: una consulta MAX por cada uno de los 24 duelos; 44 queries/snapshot público, 54 admin              | `raceProjections` compartido por snapshots, exportación y comandos | Un agregado acotado para IDs de ese bracket, en **el mismo cliente/transacción**; 23 viajes menos para 24 duelos. Incluye revisiones inefectivas y null cuando no hay revisión. | Bajo; regresión de última revisión tras reversión y de bracket vacío.                       |
| Alta: los mismos 40 snapshots históricos se validaban 25 veces por operación con 20 resultados efectivos | `statistics` (público, privado, admin, TV)                         | Validar historia una vez por operación, manteniendo esquema, orden y `.find` original; elimina 960 validaciones de snapshots repetidas por llamada en ese fixture.              | Bajo; igualdad de respuestas y rechazo de historia inválida. Sin cache entre transacciones. |
| Observado: roster/bracket/ranking se vuelven a leer en estadísticas y conciliación                       | Snapshot/admin                                                     | Se conserva. El ensayo determina si las dos correcciones anteriores bastan; reutilizar proyecciones mutables dentro de comandos ampliaría el riesgo.                            | Sin cambio.                                                                                 |
| Observado: conciliación admin completa y lectura del ledger                                              | Diagnóstico/admin                                                  | Se conserva cada validación. No se detectó fallo `RECONCILIATION_FAILED` en el torneo sintético.                                                                                | No se infiere integridad de datos reales.                                                   |
| Observado: reapertura SSE al cambiar pestaña; JSON inicial seguido de refresh de apertura                | Participante/admin/TV                                              | Se midió en navegador; se conserva la recuperación y propiedad actuales.                                                                                                        | Sin cambio de frescura/revocación.                                                          |
| Tablas pequeñas; planes acotados                                                                         | Agregado de revisiones, ledger de conciliación                     | Sin índices ni migraciones nuevos. Revisar planes sanitizados en evidencia; una secuencial pequeña puede ser apropiada.                                                         | Sin coste adicional de escritura/almacenamiento.                                            |

## Reproducción segura

Requiere Node/pnpm del repositorio, Docker, OpenSSL y Chromium de Playwright. Los
comandos siguientes no contienen credenciales: obtener `PERF_DATABASE_URL` de una
variable local privada que apunte a una base **descartable terminada en `_test`**.
Crear previamente, con el propietario local, una base separada, por ejemplo
`derby_perf_test`, en el postgres-test de Compose. No compartirla con integración/E2E.

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait postgres-test
pnpm exec playwright install chromium
pnpm build
# PERF_DATABASE_URL ya exportada para la base local descartable del ensayo.
PERF_OUTPUT=private/performance/run.json PERF_SOAK_SECONDS=1200 pnpm perf:local
```

El arnés rehace public/drizzle, migra, aplica grants de un rol runtime propio y
crea únicamente un admin sintético mediante fixture de bootstrap. Los otros 25
participantes se crean/inscriben por API; **todas las cookies se obtienen mediante
login real**, incluidos los accesos familiares. Solo acepta BD loopback `_test`
sin parámetros URL; HTTP y TLS se fijan a loopback 3197/3497. No hay opción remota.
No lee `.env`, no admite URL de la aplicación familiar y no instala certificados.
Los secretos sintéticos aleatorios, cookies y cuerpos permanecen en memoria. Los
resultados bajo `private/` no se versionan; la evidencia publicada contiene solo
métricas, códigos, conteos y planes sin SQL ni valores enlazados.

Para comparar dos builds con **la misma base y sesiones**, arrancar el arnés con
el build base y una ruta de señal inexistente:

```sh
PERF_OUTPUT=private/performance/comparison.json \
PERF_COMPARE_SIGNAL=private/performance/candidate-ready \
PERF_SOAK_SECONDS=1200 pnpm perf:local
# Esperar “Baseline ready”; en otra terminal, aplicar el diff candidato:
pnpm build
touch private/performance/candidate-ready
```

La pausa conserva la base de 20 carreras resueltas, 500 apuestas y una reversión
seguida de corrección. No usar una señal preexistente. El arnés reinicia solo su
servidor local; compara 29 proyecciones completas (4 públicas/admin/diagnóstico y
25 privadas, omitiendo únicamente serverTime), repite las tres rondas de lecturas,
vuelve a establecer 50 streams y termina las cuatro carreras restantes. Para
ensayar el commit base después de esta entrega, usar un checkout aislado y copiar
el arnés de esta entrega; no deshacer cambios ajenos para reconstruir una base.

En cada ronda: seis ráfagas de 25 snapshots, seis de 25 privados y seis pares
admin/TV, con 200 ms entre grupos. Es un microbenchmark de ráfagas, **no** la tasa
normal de 25 personas. Después: 25 streams con lectores que usan la clase real
`EditionSynchronization`, 22 streams adicionales de esos mismos usuarios y tres
superficies Chromium independientes (participante comparte la primera sesión,
admin y familia/TV). Son 50 conexiones, no 50 personas ni 25 navegadores completos.
Cada carrera recibe 25 apuestas válidas casi simultáneas; propio corredor se
selecciona a sí mismo. Se repiten intenciones idénticas de apuesta y liquidación.
La preparación usa countdown físico de 3 s y espera real; no acelera el reloj del
servidor. En el soak, las cuatro carreras se espacian en el intervalo total, con
una lectura cada 5 s rotando usuarios y un admin cada 60 s, además del fan-out SSE.

Recuperación: desconectar/reconectar siete streams, offline/online de Chromium,
interrumpir lectura, cambio de foco, pausa/reanudación, revocar sesión y esperar
heartbeat terminal, comprobar 401, logout y cierre de todos los contextos. La
visibilidad real observada se registra; un Chromium headless que permanezca visible
no sustituye una prueba de background/throttling en teléfonos. Una subida JPEG
sintética se mide aparte. Integración cubre audio/rangos y sus límites runtime.

Instrumentación **solo en `scripts/performance/server.mjs`**, nunca importada por
main: Pino normal serializa a un sink local, AsyncLocalStorage para operaciones,
conteos/tiempos de queries y adquisición, transacción y SELECT de lock Edition;
este último incluye ejecución y espera, no es un contador exacto de lock waits.
No registra SQL, parámetros, cookies ni cuerpos. Muestras numéricas acotadas a
20 000 por serie; recursos cada 250 ms. La duración SSE queda fuera de percentiles
HTTP ordinarios. Tiempo BD es suma de duración observada por el driver (incluye
red, parseo y event-loop); no equivale a CPU PostgreSQL ni a execution time EXPLAIN.
Convergencia DOM se mide desde timestamp del recibo, tomado justo antes del COMMIT:
es una **cota superior conservadora** del tiempo commit→visible, no el instante
exacto del commit. Fotos/audio/inicio/liquidación se reportan aparte.

## Resultados

Evidencia numérica: [local-comparison.json](../evidence/performance/local-comparison.json).
Generación: `node scripts/performance/summarize.mjs private/performance/final-comparison.json docs/evidence/performance/local-comparison.json`.
No se versiona el registro bruto ni cuerpos de respuesta.

Entorno: Apple M5, arm64/macOS, 10 CPU lógicas, 24 GiB RAM; Node 26.13.1,
pnpm 10.34.10 y PostgreSQL 18.1 en Docker local (10 CPU, 7.75 GiB asignados,
`max_connections=100` local). Servidor Node, generador y Chromium comparten máquina.
Build de producción y mismas opciones de pool/instrumentación en ambas revisiones.
Comparación sobre **exactamente la misma base**, 25 corredores/apostadores, un admin
sin participante, familia/TV, 24 duelos; 20 resueltos, 500 apuestas, 1.075 movimientos,
22 revisiones (incluye reversión/corrección). Tres rondas por build: 936 lecturas HTTP,
150 públicas + 150 privadas + 6 admin + 6 TV en cada ronda. Ningún error inesperado.

Latencia HTTP completa observada por el generador, ms, una vez recibido el cuerpo:

| Ruta         | p50 antes → después, ronda 2 | p95 antes → después, ronda 2 | p99 antes → después, ronda 2 | Rango p95 de las 3 rondas, antes → después |
| ------------ | ---------------------------- | ---------------------------- | ---------------------------- | ------------------------------------------ |
| Público      | 258.5 → 141.7                | 418.2 → 222.5                | 430.2 → 234.4                | 418–425 → 220–222                          |
| Privado /me  | 160.7 → 58.2                 | 279.4 → 96.3                 | 282.1 → 96.6                 | 271–279 → 96–97                            |
| Admin        | 50.6 → 35.3                  | 58.5 → 37.7                  | 58.5 → 37.7                  | 52–59 → 38–45                              |
| TV/broadcast | 38.1 → 18.5                  | 46.0 → 19.7                  | 46.0 → 19.7                  | 39–46 → 20–24                              |

Admin/TV tienen solo 6 muestras por ronda; sus p95/p99 son máximos de muestras
pequeñas. La reducción pública repetida es aproximadamente 47–48%, la privada
64–65%; no se extrapola a Render. Conteos SQL incluyen BEGIN/COMMIT/autorización:

| Ruta    | Queries antes → después | Tiempo BD acumulado medio, ms, ronda 2 | Adquisición p95, ms, ronda 2 |
| ------- | ----------------------- | -------------------------------------- | ---------------------------- |
| Público | 44 → 21                 | 71.0 → 38.9                            | 341.8 → 185.2                |
| Privado | 21 → 21                 | 46.6 → 18.0                            | 220.3 → 77.4                 |
| Admin   | 54 → 31                 | 34.4 → 21.1                            | 0.011 → 0.016                |
| TV      | 44 → 21                 | 27.1 → 13.6                            | 0.004 → 0.005                |

El tiempo BD del driver incluye espera del event-loop. La caída en privado sin
reducir queries es compatible con menos bloqueo al validar otras respuestas; esta
atribución es una inferencia, no un perfil de CPU PostgreSQL. No interpretarlo como
reducción idéntica de CPU PostgreSQL. Transacción pública p95 114.2 → 69.6 ms;
privada 68.5 → 22.5 ms. CPU media del proceso durante las rondas 75–79% → 62–64%
de un core; duración por ronda menor. No se usó RSS entre procesos recién iniciados
y calentados para prometer ahorro. El agregado de revisiones usó secuencial sobre
22 filas, 0.036 ms; ledger, índice PK sobre 1.075 filas, 0.136 ms. Sin índice nuevo.

**Soak candidato: 1.200 s reales, 50 SSE en las 4.775 muestras de recursos.**
25 lectores HTTP con coalescencia real + 22 dispositivos extra + 3 superficies
Chromium. Cuatro carreras, 100 apuestas nuevas, duplicados explícitos de intención;
2.432 peticiones API (2.03/s de media, con ráfagas), más SSE. No es 25 requests/s.
El generador propio tuvo CPU p99 19.9% y máximo 29.9% de un core; no se observó que
limitara el ensayo, pero Chrome/PG/builds compartían el host. No se compararon dos
soaks completos: el antes/después se limita a las lecturas idénticas anteriores.

| Operación durante el soak      | n servidor | p50 / p95 / p99 servidor, ms | Objetivo provisional                |
| ------------------------------ | ---------- | ---------------------------- | ----------------------------------- |
| Público                        | 978        | 209 / 616 / 725              | **No cumple** p95 ≤500              |
| Privado                        | 978        | 214 / 616 / 731              | **No cumple** p95 ≤500              |
| Admin                          | 84         | 81 / 462 / 827               | Cumple p95 ≤500; cola larga visible |
| TV                             | 32         | 326 / 602 / 630              | **No cumple** p95 ≤500              |
| Apuesta, incluye 4 replays     | 104        | 406 / 684 / 782              | Cumple p95 ≤1.000                   |
| Cerrar apuestas                | 4          | 413 / 451 / 451              | Cumple; muestra pequeña             |
| Iniciar intento                | 4          | 311 / 324 / 324              | Cumple; muestra pequeña             |
| Liquidación, incluye 4 replays | 8          | 9 / 54 / 54                  | Medir aparte; 4 efectos únicos      |

HTTP real en lectores simulados: p95 público 603 ms, privado 613 ms y apuestas
688 ms. Las medidas del servidor incluyen también navegadores, de ahí la diferencia.
El déficit de lecturas coincide con la espera de pool: p95 580–588 ms en público/
privado y 566 ms en TV; queries acumuladas medias 28/28 ms y transacciones p95
40–45 ms. Hubo hasta 72 adquisiciones en cola brevemente; p95 de muestras de waiters
fue 0 y terminó en 0. En apuestas, transacción p95 111 ms y consulta de lock Edition
p95 93 ms (incluye ejecución/espera del driver, no un lock wait puro). No se aumentó
pool/timeout para ocultarlo. **No se declara
superado el objetivo de 500 ms**, ni capacidad de Render garantizada. Reutilizar
más lecturas o estrechar invalidaciones requeriría otra comparación y pruebas de
coherencia; no se añadió una cache ni se retiró conciliación para perseguir ese número.

Convergencia real de DOM después de cada liquidación: participante p95 391 ms,
TV 392 ms, cuatro muestras por superficie, cota superior desde timestamp del recibo.
Cumple el objetivo provisional de 2 s en estas muestras, no es una distribución
representativa de redes móviles. Sin pérdida del último resultado tras reconexión.

Presupuestos separados para ensayo local: inicio y liquidación con efecto, ≤3 s
cada uno (operaciones excepcionales que incluyen todo el chequeo bajo lock); JPEG
sintético ≤5 s, incluyendo decodificación/fsync. Inicio base de 25 personas: 33 ms,
114 consultas, una muestra; no se midió otro inicio candidato equivalente. Liquidación
con efecto: máximo HTTP 54.3 ms en cuatro ciclos; replays se distinguen por su misma
intención y ausencia de efectos adicionales. JPEG 1800² de color sólido: 33.9 ms,
una muestra. No son presupuestos transferibles al hardware cloud ni a imágenes reales.
Para música se conservan los presupuestos existentes de 15/20 s SQL/driver y 5 min
HTTP; no hay un benchmark de throughput de audio en esta entrega.

Fan-out observado por navegador, sin cambio de settings:

| Viaje / evento                   | Antes                                            | Candidato                                                                                                     |
| -------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Apertura participante            | 2 snapshots + 2 /me, 1 SSE, 3 sesión             | 2 snapshots + 2 /me, 1 SSE, 2 sesión                                                                          |
| Cinco pestañas participante      | 2 snapshots + 2 /me, 2 reaperturas SSE, 1 sesión | Igual; solo 1 SSE simultáneo                                                                                  |
| Cuatro carreras (solo candidato) | Sin comparación completa                         | Participante 32 snapshots + 32 /me; admin 32 snapshots + 108 directorio; TV 32 broadcast + 120 listados audio |

Son 8 lecturas por recurso/ciclo en cada superficie del navegador, frente a 31
cambios lógicos/ciclo; la coalescencia ya existente evita una lectura por cada apuesta.
La diferencia de sesión inicial depende de montaje/foco y no es una optimización
introducida. El directorio admin sigue recibiendo invalidaciones amplias: trabajo
residual medido. El control HTTP del arnés también hace lecturas extra para obtener
versiones antes de comandos; sus conteos no se presentan como viaje exacto de la UI.
Payload local **sin compresión**, p95: público 192.823 bytes, admin 340.341 bytes,
privado 16.373 bytes. La igualdad de las 29 proyecciones demuestra que los cambios
no reducen payload ni alteran permisos/resultados. Revisar egress y Content-Encoding
reales antes de plantear compresión; no se cambió el contrato ni se comprimió SSE.

Recursos: CPU media del soak 2.32% de un core, p99 82.9%, máximo 116.9% (GC/nativo
pueden usar más de un hilo); event-loop p95 22.1 ms con resolución de 20 ms. RSS
máxima 315 MiB, terminó en 168 MiB antes de recuperación/media. Heap medio por minuto
33–65 MiB; vuelve a 33 MiB en el minuto 19, sin crecimiento sostenido observado.
Los picos acompañan las cuatro ráfagas. No es una prueba de ausencia de fugas a plazo
indefinido. Pool total ≤5, clientes de nuevo idle al terminar cada ráfaga.

Heartbeat: 4.000 revalidaciones durante el soak, 23.840 queries (5 para admin/familia,
6 para participante), aproximadamente 19.9 queries/s incluyendo transacciones;
transacción p95 8.0 ms, adquisición p95 26.1 ms. No se reservó cliente por stream.
Los heartbeats sin cambio no disparan snapshots adicionales. Hubo 5.922 entregas
state.changed a los streams HTTP durante ciclos/recuperación; los tres navegadores
se cuentan aparte en las peticiones anteriores.

Recuperación: siete reconexiones explícitas, terminal de revocación a los 10.27 s,
401 posterior, offline/online, lectura interrumpida y pausa/reanudación convergentes.
Chromium headless mantuvo `visibilityState=visible`: el background físico queda
pendiente. Logout cerró el SSE participante; después de cerrar contextos/lectores,
SSE activos=0, pool idle=5 y waiting=0. Antes de cerrar Fastify aún había 57 handles
TCP compatibles con sockets HTTP keep-alive/PG y 6 timers; el proceso terminó
limpiamente y una consulta independiente confirmó **0 conexiones runtime** después.
No se afirma que esos handles fueran cero antes del shutdown.

Conciliación final exacta: **25 wallets, 25 créditos iniciales, 600 apuestas,
1.275 movimientos, cero reservas**, reversión/corrección y cierre completados.
29 proyecciones antes/después idénticas salvo serverTime. Cero errores inesperados,
cero timeouts de adquisición/HTTP y cero errores de stream. Dos 403 de límites de
rol y un 401 por revocación fueron rechazos esperados y se registran por separado.

## Verificaciones ejecutadas

| Comprobación                                                                                                                                              | Resultado                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`                                                                                                                          | Correcto; sin dependencias nuevas.                                                                                                                   |
| `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`                                                                                          | Correctos.                                                                                                                                           |
| `pnpm test`                                                                                                                                               | 216 pruebas, incluidas cinco regresiones del agregado, validación compartida y guardas del arnés.                                                    |
| `TEST_DATABASE_URL=... pnpm test:integration`                                                                                                             | 198 pruebas correctas, 103.53 s; transacciones, autorizaciones, conciliación, idempotencia, reversión, audio de 20 MiB y límites runtime existentes. |
| `TEST_DATABASE_URL=... pnpm test:e2e`                                                                                                                     | 50 + 1 de fotos correctas, Chromium.                                                                                                                 |
| `pnpm test:e2e:m04`, `:m05`, `:m06`                                                                                                                       | 4 / 2 / 2 correctas, Chromium.                                                                                                                       |
| `pnpm exec playwright test --config playwright.m07.config.ts broadcast.spec.ts admin-continuity.spec.ts audio.spec.ts`                                    | 8 correctas, Chromium.                                                                                                                               |
| `E2E_ORIGIN=https://localhost:3443 E2E_BROWSER=webkit pnpm exec playwright test --config playwright.m07.config.ts admin-continuity.spec.ts audio.spec.ts` | 6 correctas, HTTPS con proxy temporal de `scripts/https-rehearsal.ts`; proxy retirado.                                                               |
| `docker build -t derby:performance .`                                                                                                                     | Correcto; etiquetado local como derby:m07 para el smoke existente.                                                                                   |
| `TEST_DATABASE_URL=... pnpm test:docker`                                                                                                                  | Correcto; autenticación/torneo por HTTP, runtime restringido, UID no root, ledger protegido y cierre limpio.                                         |

`TEST_DATABASE_URL` siempre apuntó a la base descartable distinta del ensayo.
Integración, suites E2E y smoke se ejecutaron **en secuencia** entre sí; el ensayo
sostenido usó `derby_perf_test`. Durante parte del soak hubo build Docker y pruebas
en el mismo host/instancia PG (otra base); registrar esta competencia, no atribuir
sus picos a Render. Las comparaciones de ráfagas se hicieron antes de esas suites.
Las capturas regeneradas por E2E se retiraron del diff; no hay rediseño visual.

No se ejecutó la suite visual M07 completa: no cambió la UI y se seleccionaron
los flujos afectados de sincronización/economía. Tampoco se ensayaron 25 navegadores/50
personas, throttling real de teléfonos, Wi-Fi, cold start ni límites de disco en
Render. Tampoco se midió throughput de música de 20 MiB ni fotos reales de alta
entropía; las pruebas funcionales existentes cubren transferencia/rangos y límites,
y el arnés mide un JPEG sintético de color sólido. Los resultados físicos del
fixture usan un tiempo sintético válido de 50 ms; el intervalo entre carreras del
soak sí se distribuye a cinco minutos. No es un ensayo de carreras físicas reales.
No hubo acceso a métricas/configuración del proveedor ni prueba de carga cloud,
prohibida para esta tarea. La imagen compilada local no se publicó ni desplegó.

## Operación, coste y rollback

El build Docker usa multi-stage, runtime no root, SPA compilada y un proceso Node;
no se cambia el blueprint ilustrativo. Shell y assets con hash devolvieron `public, max-age=0` y ETag débil en
HTTP local; sin Content-Encoding. Se conservan estos headers de fastify-static; JSON autenticado no-store, fotos/audio private no-store, SSE no-store
sin buffering. No se añadió compresión ni se cambió caching. Las fotos requieren
volumen persistente; audio ya reside en BD y hasta 400 MiB por edición entra en su
backup. No usar la capacidad de RAM/precio sugerida históricamente en README como
si fuera la configuración Render real.

Mantener inicialmente los tiers reportados. Sin CPU/RAM/plan/región/connection limit
reales ni métricas cloud, este ensayo no fundamenta upgrade, downgrade ni ahorro.
El dueño debe verificar instancias/procesos, límites y región y registrar un ensayo
representativo con dispositivos/Wi-Fi reales antes de cambiar coste. Presupuesto:
`5 × procesos runtime + migración + administración + margen < límite real BD`.
El pool no debe igualarse al número de participantes. Verificar URL privada entre
servicios de la misma región y conservar migrador separado del runtime. Referencias
oficiales: [conexiones del pool](https://node-postgres.com/apis/pool),
[servicios y red regional Render](https://render.com/docs/web-services).

Entrega: revisar diff y pruebas, construir servidor y SPA y desplegar **solo con
acción autorizada del propietario**. No hay migración ni variables runtime nuevas.
Los roles y esquema de performance son exclusivamente locales; no ejecutar el
arnés de carga ni sus grants en producción. Tras despliegue autorizado: comprobar
live/ready, login y revocación, tres superficies y una carrera completa, reconciliar
sin reparar datos y observar p95/pool/RSS. Mantener recibos ante resultados inciertos.

Rollback técnico: volver a la imagen/revisión anterior del servidor y SPA con el
procedimiento habitual de release. No se revierte esquema ni se borra/restaura
ledger; las escrituras conservan el mismo modelo y contratos. No confundirlo con
la reversión competitiva de resultados. Si aparece un desajuste de conciliación,
seguir el runbook de recuperación; estas optimizaciones no autorizan reparar datos.
