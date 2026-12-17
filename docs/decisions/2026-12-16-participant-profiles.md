# M03-DR-001 — Unificar la edición administrativa de perfiles

Fecha: 2026-12-16. Aprobación explícita del organizador en esta conversación:
«Sounds good I agree with all of your recommendations», seguida de la instrucción
de implementar. Esta decisión local documenta esa autorización; no modifica Notion
ni los snapshots fieles de las especificaciones originales.

## Problema y decisión

Las identidades permanentes y sus perfiles por edición siguen siendo datos separados.
La interfaz anterior permitía editar nombre/apodo/personaje desde dos formularios con
alcances distintos, por lo que un guardado parecía no persistir al consultar el otro.

Habrá un solo editor administrativo visible de nombre, apodo y personaje en
«Participantes y cuentas». Antes de iniciar, si la identidad está inscrita en la
edición seleccionada, «Guardar perfil» actualiza ambos perfiles en una transacción:
permanente y únicamente esa edición. El formulario de inscripción queda limitado a
canRace/canBet, Elo inicial y procedencia. La lista completa reemplaza los buscadores
rutinarios de nombre/apodo y código privado.

## Alcance exacto y compatibilidad

- Se reutiliza PATCH /api/admin/editions/:editionId/participants/:participantId con
  su payload cosmético existente, UUID, versión esperada y recibo. Cualquier patch
  cosmético administra el perfil resultante completo de esa edición y lo guarda
  también como default permanente. Un patch solo de modalidad/rating no toca defaults.
- Draft y prepared permiten este guardado conjunto; generar/confirmar el bracket no
  congela cosméticos. Un cambio solo cosmético conserva bracket y confirmación.
- Sin inscripción en la edición seleccionada, el editor usa el PATCH global existente
  y cambia solo defaults. Después de start, el editor administrativo explica que el
  guardado global afecta futuras inscripciones; no modifica el perfil competitivo de
  la edición iniciada. Se preserva la guarda pre-start del PATCH administrativo roster.
- PATCH global sigue siendo explícitamente de defaults para clientes de API. No
  busca ni modifica automáticamente las inscripciones de todos los años. La UI elige
  el comando de edición cuando corresponde. El endpoint propio del participante
  conserva sus reglas cosméticas y su alcance previo, sin sincronización global nueva.
- No se reescriben otras ediciones, perfiles congelados de duelos, leaderboard inicial,
  archivos finales, apuestas, Elo o wallets. No hay backfill de perfiles que ya difieran:
  la sincronización ocurre solo al guardar explícitamente en la edición seleccionada.
- Se conserva POST /api/admin/participants/lookup para recuperación de altas con
  respuesta perdida. Se retira únicamente su formulario de búsqueda rutinaria.
  No se publican ni persisten credenciales en cachés/receipts/storage.

Esta aprobación sustituye la semántica anterior de «roster.updated cosmético modifica
solo EditionParticipant» para administración antes de start. No cambia BR de historia
inmutable ni modalidades/rating congelados, ni añade endpoints, tablas o infraestructura.

## Integridad e implementación

Edition FOR UPDATE primero, revalidación de cuenta/sesión, reserva/replay autorizado,
versión y guardas actuales; luego Participant y roster. El helper de perfil recibe la
transacción del caller y jamás hace commit interno. Defaults, perfil de edición,
auditoría roster.updated, versión y recibo se confirman juntos. Fallo de validación o
COMMIT revierte ambas copias. Replay devuelve el recibo original sin resincronizar
un default editado posteriormente ni publicar SSE.

Distintas ediciones bloquean su propia fila Edition y serializan el default compartido
por Participant. El último guardado explícito confirmado determina el default; cada
edición conserva su perfil propio. No se bloquean ni reescriben otras ediciones.

El admin tiene un controlador de comandos por edición compartido entre inscripción,
perfil y torneo, con otro controlador estable para crear ediciones. Una intención
pendiente/desconocida bloquea nuevas acciones de esa edición y la selección de otra,
y se conserva la recuperación UUID/payload tras refresh. Directory observa el snapshot
compartido sin abrir otro SSE. Los eventos admin y los commits invalidan también el
directorio para mostrar los defaults autoritativos.

## Verificación

Pruebas PG reales: persistencia conjunta, alcance entre años, bracket/confirmación
conservados, ausencia de créditos, historia final y perfiles congelados intactos,
replay sin sobrescribir defaults posteriores, rollback por validación/COMMIT, versión
obsoleta, reset vs comando y profile vs start / dos ediciones concurrentes.

E2E: un solo editor antes del sorteo, una sola escritura HTTP, UI bloqueada durante
el comando, reload de nombre/apodo/personaje, inscripción sin cosméticos, ausencia de
buscadores, lista/controles de cuenta, respuesta perdida y recibo histórico sin regresión.
Las pruebas anteriores de recuperación por código siguen vigentes.
