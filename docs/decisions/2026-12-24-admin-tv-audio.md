# Audio de TV controlado desde Transmisión

Fecha: 2026-12-24. Fuente de autorización: petición explícita del organizador en
esta sesión para mover selección, reproducción, pausa y volumen a administración,
y dejar solo Pantalla completa en TV. No se modificó Notion.

Sustituye la interacción local descrita en el runbook de audio anterior y la
preferencia de volumen exclusivamente local de arquitectura 03 para esta función.
La experiencia TV 06 ya asigna al admin el control de escenas y audio. El cambio
no modifica reglas competitivas ni amplía el milestone.

PostgreSQL conserva selección, reproducción solicitada y volumen por edición.
Una tabla acotada y dos rutas específicas bastan; se reutilizan auth, transacciones
y el cliente HTTP existentes. La TV aplica el estado mediante consultas cada dos
segundos, sin nuevos servicios, dependencias ni tipos de SSE. Los temporizadores
del navegador y la red pueden retrasar la aplicación. El volumen usa enteros
0..100; las versiones usan BIGINT/string sin conversión a Number.

Las órdenes son presentación reversible y usan comparación de versión bajo el
lock Edition. Una orden que ya produjo commit no puede aplicarse otra vez con
su versión antigua, aunque llegue después de otra orden. No se añade un recibo
competitivo ni se reutiliza una respuesta histórica como estado actual. Tras
incertidumbre se consulta el estado vigente y se requiere una nueva acción
consciente del admin para otra orden. Selección, validación de archivo y borrado
permanecen dentro de la misma transacción autorizada.

Cada TV conserva su avance local mientras permanece abierta. Pausar/continuar y
finalizar/reproducir usan el mismo elemento multimedia; cambiar de escena no lo
desmonta. Recargar la TV vuelve al inicio del archivo seleccionado y conserva la
orden y volumen del servidor. No se promete sincronización exacta entre TV ni
confirmación remota de salida de audio. Se respeta el bloqueo de autoplay y se
reutiliza Pantalla completa como interacción local para intentar habilitarlo.

Entrega y evidencia: [runbook de audio](../runbooks/tv-audio.md).
