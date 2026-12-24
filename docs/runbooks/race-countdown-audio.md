# Sonido de salida desde Control de carrera

**Iniciar cuenta regresiva** reproduce el sonido en el dispositivo del admin que
pulsa el botón. Se precarga al abrir la consola de admin y `play()` se llama dentro
del mismo clic, después de validar y conservar la intención local, antes de esperar
la respuesta HTTP. Cada intento nuevo empieza desde el principio. El sonido no se
reproduce automáticamente en TV, otros admins, recargas, reintentos de una intención
ni consultas de comprobante.

El organizador proporcionó `Mariokart_countdown.mp3` en la raíz. El original queda
intacto. El asset servido es
`apps/web/src/assets/mariokart-countdown.wav`: PCM estéreo de 44.1 kHz/16 bits,
derivado del archivo existente, sin sintetizar ni añadir material. Se retiraron
10 804 muestras iniciales (aproximadamente 245 ms de preámbulo). Los tres avisos
quedan aproximadamente en 0/1/2 s y la señal de salida en 3 s; se conserva su cola
natural. El archivo completo dura aproximadamente 4.317 s, no se acelera ni se
corta la señal final a los tres segundos. Vite lo entrega como asset con hash.

El reproductor pertenece al shell persistente de admin: cambiar entre Control de
carrera, Transmisión u otras pestañas de la misma edición conserva el elemento de
audio y la posición actual hasta terminar. Volver a Control de carrera no reinicia
el sonido. Se puede abrir Transmisión durante la cuenta para preparar la canción.
La navegación dentro de la misma edición también sigue disponible mientras la
respuesta de inicio esté pendiente o deba consultarse su comprobante. La intención
permanece en el shell; las escrituras competitivas adicionales y el cambio de
edición conservan sus bloqueos. El control de música de TV tiene su propia versión
y puede usarse sin esperar la respuesta del inicio de carrera.

La reproducción se detiene al enviar una cancelación, recibir rechazo o resultado
desconocido, observar un intento cancelado/reemplazado, pausar la edición o salir
de la consola o cambiar de edición. Un fallo, bloqueo del navegador o descarga
incompleta muestra un aviso y permite seguir el reloj visual. Si la descarga se
interrumpe durante reproducción, se detiene para evitar una señal de salida tardía.
El sonido nunca determina un resultado ni cambia reglas, contratos, persistencia
o escenas.

La salida inmediata solicitada está anclada al clic local. El reloj oficial sigue
derivándose de timestamps del servidor, que crea los tres segundos al procesar el
comando. Por ello, la latencia de red/procesamiento y la de altavoces pueden separar
ligeramente la señal sonora del reloj de admin/TV; no se promete sincronización
exacta entre dispositivos. Ante respuesta incierta, conservar la intención y usar
el comprobante habitual. La reproducción local no demuestra que hubo commit.

## Verificación local

Las pruebas `countdown audio` de `tests/e2e-m07/admin-continuity.spec.ts` usan una
base exclusiva `*_test` y el audio real proporcionado. Cubren reproducción antes
de liberar el request, llamada en el mismo clic, cancelación, reinicio, continuidad
al navegar a Transmisión/Resumen y volver conservando el mismo elemento, finalización
natural, ausencia de autoplay tras recarga, rechazo, respuesta perdida tras commit,
recuperación sin repetir audio, almacenamiento local denegado y bloqueo de `play()`.
Dos escenarios a 1440/390 px retienen la respuesta HTTP de inicio después del commit
y exigen navegación habilitada y un cambio real de volumen antes de liberarla.
La versión anterior falla esa comprobación al mostrar el sidebar deshabilitado.

Resultado local de la corrección del bloqueo: build, lint, format:check, typecheck
y 235 pruebas unitarias correctos. Las diez pruebas de continuidad de admin pasan
en Chromium y en WebKit sobre HTTPS local (20 ejecuciones), incluidas las dos
respuestas demoradas, navegación durante resultado desconocido y recuperación
sin repetir audio. La regresión completa de control remoto de música de TV se
verificó en la entrega anterior; en esta corrección se comprueba el cambio real de
volumen con el inicio pendiente.
Las suites de integración y M07 completa no se repitieron: no hay cambios de
backend y la regresión se concentró en el flujo de comandos/presentación afectado.

El ensayo físico en el dispositivo y los altavoces del evento queda pendiente;
los navegadores automatizados no verifican la salida acústica ni latencia Bluetooth.
No requiere migraciones ni dependencias nuevas. No se ha desplegado.
