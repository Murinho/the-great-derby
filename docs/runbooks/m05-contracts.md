# M05 — Contratos implementados

OpenAPI generado desde Zod y Fastify: versión 0.5.0, 40 métodos / 37 paths.
Consultar `/docs` en desarrollo. No se añaden endpoints de reloj, preview o pago.
Todas las rutas siguientes son POST admin bajo
`/api/admin/editions/:editionId/matches/:matchId`, exigen sesión, Origin exacto e
`Idempotency-Key` UUID v4. Bodies estrictos; V es expectedStateVersion string BIGINT.

| Ruta               | Body además de V                                                                      | Éxito                       |
| ------------------ | ------------------------------------------------------------------------------------- | --------------------------- |
| start-attempt      | expectedState: betting_closed o repeat                                                | 201 receipt.result.attempt  |
| cancel-countdown   | expectedAttemptId                                                                     | 200 receipt                 |
| repeat             | expectedAttemptId, reason, explanation obligatoria para other                         | 200 receipt                 |
| provisional-result | Unión descrita abajo                                                                  | 200 receipt                 |
| settle             | expectedRevision (número, 0 sin previa), expectedWinnerId, expectedAttemptId nullable | 200 receipt.result.revision |

physical: kind, winnerId, expectedAttemptId no nulo, observedFinishMs y timingMethod
ambos nulos o ambos válidos (0..120000 ms entero; método no vacío, hasta 40 caracteres).
No se toma el tiempo del formulario. Se admite captura tardía de llegada observada válida.
forfeit: kind, winnerId, expectedAttemptId nullable y reason no vacío. El motivo vigente
se conserva en audit_logs por match; correcciones posteriores reemplazan el motivo a
confirmar, sin borrar auditorías anteriores. Sin apertura se congela perfil/rating,
sin fabricar momios, probabilidad ni timestamps de apertura.

Los snapshots públicos exponen intentos, fases temporales, resultado propuesto u
oficial con referencia de revisión, ratings exactos previos/posteriores y rankings
before/after sanitizados. El admin recibe el motivo del provisional y allowedActions.
El snapshot privado añade payout exacto desde ledger y revisionId en movimientos.
No se proyectan apuestas, ledger ni D/C de otros propietarios al público/familia/TV.

Settle verifica V, última revisión, ganador e intento bajo el lock Edition, después
de consultar recibo autorizado. Crea revisión, ledger, wallets, resolución de apuestas,
Elo simultáneo, avance, snapshots, broadcast, auditoría, versiones y recibo dentro de
una transacción. No hay paso de pago manual. Refetch tras commit; replay no incrementa
versiones ni publica SSE. Ante resultado desconocido se conserva UUID y payload en
sessionStorage por actor/edición; 404 de comprobante no prueba rechazo.

Rollback/void/reschedule/pause/resume/cierre final siguen pendientes de M06.
rollbackEligibility identifica la última revisión settled pero mantiene allowed=false
porque el comando aún no existe. Abrir el siguiente duelo o liquidarlo por retiro
sin apertura bloquea el anterior en la misma transacción. Presentarlo no lo bloquea.
