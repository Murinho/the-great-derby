# Sonido de salida desde Control de carrera

**Iniciar cuenta regresiva** reproduce el sonido en el dispositivo del admin que
pulsa el botón. Se precarga al abrir Control de carrera y `play()` se llama dentro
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

La reproducción se detiene al enviar una cancelación, recibir rechazo o resultado
desconocido, observar un intento cancelado/reemplazado, pausar la edición o salir
del panel. Un fallo, bloqueo del navegador o descarga incompleta muestra un aviso
y permite seguir el reloj visual. Si la descarga se interrumpe durante reproducción,
se detiene para evitar una señal de salida tardía. El sonido nunca determina un
resultado ni cambia reglas, contratos, persistencia o escenas.

La salida inmediata solicitada está anclada al clic local. El reloj oficial sigue
derivándose de timestamps del servidor, que crea los tres segundos al procesar el
comando. Por ello, la latencia de red/procesamiento y la de altavoces pueden separar
ligeramente la señal sonora del reloj de admin/TV; no se promete sincronización
exacta entre dispositivos. Ante respuesta incierta, conservar la intención y usar
el comprobante habitual. La reproducción local no demuestra que hubo commit.

## Verificación local

Las pruebas `countdown audio` de `tests/e2e-m07/admin-continuity.spec.ts` usan una
base exclusiva `*_test` y el audio real proporcionado. Cubren reproducción antes
de liberar el request, llamada en el mismo clic, cancelación, reinicio, finalización
natural, ausencia de autoplay tras recarga, rechazo, respuesta perdida tras commit,
recuperación sin repetir audio, almacenamiento local denegado y bloqueo de `play()`.

Resultado local: build, lint, format:check, typecheck y 235 pruebas unitarias
correctos; las tres pruebas de audio pasan en Chromium. En WebKit sobre HTTPS
local pasan las ocho pruebas de continuidad de admin, incluidas las tres nuevas.
Las suites de integración y M07 completa no se repitieron: no hay cambios de
backend y la regresión se concentró en el flujo de comandos/presentación afectado.

El ensayo físico en el dispositivo y los altavoces del evento queda pendiente;
los navegadores automatizados no verifican la salida acústica ni latencia Bluetooth.
No requiere migraciones ni dependencias nuevas. No se ha desplegado.
