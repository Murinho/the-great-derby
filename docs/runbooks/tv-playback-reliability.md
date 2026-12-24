# TV: continuidad de victoria y clasificación

Petición del organizador: resultado confirmado → anuncio del ganador → animación
de clasificación → bracket, sin insertar el cuadro entre victoria y clasificación.

## Causas y corrección

`presentationPhase` insertaba explícitamente 1,5 s de bracket después de 2,5 s de
victoria. Mantiene victoria durante 4 s y pasa directamente a clasificación;
por petición posterior del organizador, su duración ahora depende del número de
páginas: ocho segundos por cada grupo de seis participantes, incluida la última
página parcial. Con 25 participantes son cinco páginas y 40 s de clasificación,
frente al límite anterior de 15 s que cortaba las páginas siguientes. Luego muestra
bracket. La final conserva su continuación a premiación y su reloj comienza al
terminar todas las páginas de clasificación.
La prueba de fases falló con el comportamiento anterior y pasa con la secuencia nueva.

Se identificaron además dos vías de reinicio en el cliente. Una nueva estimación
conservadora de `serverTime` podía retroceder las fases de la presentación. Una
reconsulta con `fresh=false` podía sustituir la clasificación por Corrección,
desmontando sus filas mientras había una actualización ajena a la escena.
Estas vías se comprobaron en código y se cubrieron con respuestas/eventos
controlados; no se inspeccionaron trazas de la sesión de producción reportada.

El reloj de presentación avanza con `performance.now()` y acepta ajustes hacia
delante, conservando el progreso si una lectura entrega una estimación anterior.
Su identidad incluye edición, versión de escena, escena, inicio y revisión.
Repetición explícita o cambio de escena utiliza inmediatamente su propio tiempo;
entrar tarde o recargar se incorpora a la fase vigente. El reloj competitivo de
salida/plazo continúa usando su estimación conservadora original.

La sincronización expone la mayor versión de escena observada como string exacto.
TV y vista previa conservan las filas durante reconsultas ordinarias o pérdida de
transporte, con el indicador de último estado. Una versión de escena más nueva
interrumpe inmediatamente una celebración obsoleta mientras se consulta el estado,
también si esa lectura falla. Las correcciones autoritativas siguen prevaleciendo.
Motion solo vuelve a medir posiciones al cambiar de página o al pasar del orden
anterior al definitivo, evitando mediciones por cada tick del reloj.

No se añaden peticiones, suscripciones, dependencias, migraciones ni cambios de
liquidación. PostgreSQL, recibos y condiciones de frescura para comandos conservan
sus garantías. Es un cambio de SPA; no requiere reparación de datos.

## Verificación local

- `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: correctos.
- `pnpm test`: 220 pruebas correctas, incluidas regresiones de reloj y versiones
  superiores a la precisión segura de Number.
- `pnpm exec playwright test --config playwright.tv.config.ts`: ocho casos de
  bracket/duelo y dos regresiones de reproducción correctos; se añadió y ejecutó
  además un caso de incorporación tardía/recarga, once casos distintos en total.
- `pnpm exec playwright test --config playwright.tv.config.ts tv-playback.spec.ts`:
  tres casos correctos en Chromium y tres usando `--browser webkit`. Cubren movimiento
  normal/reducido, historial completo de escenas mediante MutationObserver, conservación
  de nodos/orden, 25 notificaciones, duplicados, respuesta con reloj anterior,
  desconexión/reapertura, replay, corrección pendiente e incorporación/recarga.
- `pnpm exec playwright test --config playwright.m07.config.ts broadcast.spec.ts admin-continuity.spec.ts`:
  siete casos correctos con API/PostgreSQL reales: continuidad admin, intentos,
  respuestas perdidas, correcciones, acceso familiar y escenas. Base dedicada de test.

## Ensayo con 25 participantes y 50 SSE

Se ejecutó el arnés existente con el build de producción local y una base nueva,
descartable, loopback, terminada en `_test`, eliminada al terminar. Evidencia numérica
sin datos personales ni consultas: [reliability.json](../evidence/tv-playback/reliability.json).

El torneo sintético completó 24 carreras, 600 apuestas y una reversión/corrección,
con conciliación exacta: 25 wallets, 25 créditos iniciales, 1.275 movimientos y cero
reservas pendientes. Las últimas cuatro carreras usaron 50 SSE durante 80 s, tres
superficies Chromium reales y lectores HTTP/SSE autenticados para el resto.
Cero fallos HTTP inesperados, errores de navegador, errores de stream o de adquisición.
Se comprobaron siete reconexiones y revocación. Al terminar: cero SSE, pool de cinco
clientes ociosos y cero solicitudes esperando.

El ganador apareció en TV en un máximo de 724 ms desde el commit, con solo cuatro
muestras: no constituye un percentil estable. En las ráfagas, p95 HTTP público
650 ms y privado 657 ms; sigue sin cumplirse el objetivo existente de 500 ms.
El pool llegó brevemente a 75 solicitudes esperando. Este ajuste evita que esa
espera reinicie la animación, pero no elimina la latencia del backend.

El ensayo es corto y comparte hardware con otras verificaciones. No sustituye una
prueba prolongada ni valida capacidad de Render, Wi-Fi, navegador/TV físicos o
sesiones reales. No se accedió a producción ni se desplegó. Tras el despliegue del
propietario queda verificar una carrera completa y una reconexión en la TV real.
