# M06 — Contratos y operaciones

OpenAPI **0.6.0**, generado por Fastify/Zod: **48 métodos, 45 paths**. Ocho
métodos nuevos; no se añaden endpoints de clasificación, estadísticas ni campeonatos.
A = `/api/admin/editions/:editionId`, M = `A/matches/:matchId`. Sesión admin,
Origin exacto para POST e `Idempotency-Key` UUID v4. Payloads estrictos. V es
`expectedStateVersion`, string canónico BIGINT. Todas las respuestas privadas usan
`Cache-Control: no-store`.

| Método | Ruta             | Payload además de V                              | Respuesta                               |
| ------ | ---------------- | ------------------------------------------------ | --------------------------------------- |
| POST   | A/pause          | reason, 1..1000 caracteres                       | 200 CommandReceipt                      |
| POST   | A/resume         | —                                                | 200 CommandReceipt                      |
| POST   | A/close          | —                                                | 200 CommandReceipt                      |
| POST   | M/void           | expectedAttemptId nullable, reason, confirm=true | 200 receipt.result.recoveryRevision     |
| POST   | M/reschedule     | —                                                | 200 CommandReceipt                      |
| POST   | M/rollback       | targetRevisionId, reason, confirm=true           | 200 receipt.result.recoveryRevision     |
| GET    | A/reconciliation | —                                                | 200 Reconciliation, incluso si ok=false |
| GET    | A/export         | —                                                | 200 LogicalExport, attachment JSON      |

No hay campo confirm en close: la confirmación visual es obligatoria en la UI,
pero el contrato normativo solo acepta V. Un fallo de cierre no produce efectos ni
comprobante exitoso. El error público usa el envelope existente; no expone SQL.

## Transacciones y recuperación

Edition FOR UPDATE primero → autorización vigente → recibo autorizado antes de
precondiciones → V exacta/guardas → efectos, auditoría y recibo en READ COMMITTED
→ commit → invalidación SSE existente. Un replay autorizado conserva status,
comprobante y versiones originales; no publica otra invalidación. UUID con intención
distinta da IDEMPOTENCY_CONFLICT. Versiones y monedas nunca pasan por Number.

Pausa es overlay: no cambia match/attempt ni reinicia countdown/deadline. Bloquea
las mutaciones ordinarias. Las excepciones son los comandos de recuperación y el
provisional/confirmación de un retiro en el mismo duelo con anulación previa.
Reprogramar deja repeat y mantiene la pausa; hace falta resume para start-attempt.
Una anulación pendiente impide resume. El servidor revalida todo; allowedActions
solo ayuda a presentar la siguiente acción.

Void cierra la ventana, termina el intento activo si lo hay, congela contexto cuando
no hubo apertura, crea revisión void inefectiva y devuelve solo apuestas confirmed.
No altera Elo ni avanza ganador. Conserva las apuestas y su revisión; no permite
reemplazos. Reintentar con otra clave no duplica reembolso. Los poderes se derivan
exclusivamente de apuestas no voided y se pueden usar en otro duelo permitido.
No se crean apertura, odds ni intento ficticios.

Rollback solo admite el último resultado efectivo physical/forfeit cuyo match
siga settled. Apertura posterior, anulación oficial posterior aun sin apertura,
confirmación de retiro posterior y cierre bloquean el anterior en la misma
transacción. Presentar o preparar no lo bloquea. Primero invalida preparación
posterior, luego añade reversal y movimientos inversos referenciando originales,
reactiva únicamente apuestas de la revisión objetivo, restaura Elo previo exacto,
limpia el destino y vuelve a provisional. No reactiva apuestas de un void anterior.
El broadcast pasa a intermission, estado neutral existente sin referencia obsoleta.
No hay cascada, borrado, reapertura ni decremento de versiones.

La revisión provisional proyecta el último revisionNumber aunque no tenga revisionId
efectivo, para que M05 pueda confirmar una revisión nueva después de reversal/void.
La corrección física conserva el intento completed válido y sus timestamps; no
crea un intento ni reescribe su historia. Confirmar vuelve a resolver solo confirmed.

## Snapshots y archivo

Se conserva `ranking` de M05. `leaderboard` añade delta y estadísticas agregadas;
`runnerStatistics` añade trayectoria, byes/retiros, Elo e información de tiempo
fiable. `personalStatistics` amplía el resumen propio. Los datos públicos no incluyen
D/C desglosados, selecciones, poderes ni ledger ajenos. Leer un snapshot compuesto,
conciliación o export usa REPEATABLE READ READ ONLY.

P=D+C y empates de competición; el identificador solo estabiliza orden. Delta usa
rank, no índice, y el before de la última revisión comprometida, incluida la
reversión. Estadísticas usan apuestas ganadas/perdidas de revisiones físicas
efectivas; retiros, voids y resultados revertidos no cuentan. Accuracy y ROI sin
denominador son null; porcentajes se presentan a dos decimales truncados con
aritmética entera. No se incorporan premios P1 ni umbrales nuevos.

`championships` distingue provisional/final, raceChampionId, raceRunnerUpId,
coinChampionIds y doubleCrownIds. El título financiero usa el máximo entre quienes
tengan alguna predicción válida liquidada; admite empate o conjunto vacío sin
reordenar la tabla. No hay monedas adicionales ni desempate.

Close comprueba final efectiva, todos los duelos resueltos, cero reservas y
conciliación limpia. Bloquea la última revisión y congela `final_snapshot` v1 con
versiones resultantes, títulos, leaderboard completo, ratings, perfiles y achievements
vacío. Las lecturas finales usan este snapshot para los datos archivados; cosméticos
globales posteriores y otra edición no lo reescriben.

## Conciliación y exportación

Reconciliation informa categorías y referencias: wallet_ledger, reservations,
initial_credit, wallet_coverage, power_use, revision, compensation, scope, bracket,
elo. Comprueba sumas exactas, reservas originales/vigentes, payouts según contexto,
compensaciones completas, estructura del torneo, avances y cadena Elo efectiva.
GET no pausa, repara, incrementa versiones ni registra una operación competitiva.
El administrador debe investigar un fallo y conservarlo visible; no ajustar saldos.

LogicalExport v1 incluye versiones, reglas, roster/perfiles, bracket/destinos e
intentos, contexto de apertura, revisiones/reversiones/rankings, monederos, apuestas,
ledger con referencias, ratings, títulos, archivo final y auditoría permitida. Usa
allowlists explícitas y strings exactos. Excluye cuentas, sesiones, hashes, tokens,
credenciales, fingerprints, bodies de operaciones y metadata de auditoría libre.
No sube archivos ni ofrece restauración. Guardar en privado: contiene historia
económica autorizada, aun cuando Derby Coins no tienen valor monetario.

Este JSON es una **exportación lógica**, no un backup completo PostgreSQL ni una
herramienta de restauración. El backup/restore controlado, cifrado y validado en otra
base sigue siendo un procedimiento externo separado (fuente 17).
