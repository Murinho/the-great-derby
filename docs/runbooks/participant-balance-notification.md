# Indicador de cambios en Saldo

La pestaña Saldo muestra un punto naranja en su esquina superior derecha cuando
el snapshot privado contiene una liquidación propia aún sin revisar: pronóstico
ganado, perdido o reembolsado. Una carrera sin pronóstico propio, el crédito
inicial, la reserva de una apuesta y una reversión no generan avisos nuevos.
Los cambios llegan mediante la reconsulta existente tras SSE o recuperación;
no se deducen del importe disponible ni del resultado público.

Abrir Saldo marca como vistas las liquidaciones mostradas. Si los datos todavía
cargan, se espera a disponer de ambos snapshots con la misma stateVersion. Las
actualizaciones recibidas mientras Saldo está abierto también quedan vistas al
mostrarse. Una nueva liquidación, incluso tras corregir la misma carrera, vuelve
a encender el indicador cuando el usuario está en otra pestaña.

Se conserva únicamente el mayor ID de movimiento revisado en localStorage, con
clave por cuenta y edición; los movimientos y saldos siguen siendo autoritativos
en PostgreSQL. El aviso pendiente y su descarte sobreviven a una recarga en ese
navegador. El marcador no se sincroniza entre dispositivos. Sin almacenamiento
del navegador funciona durante la vida de la vista. No hay migraciones, cambios
de contratos ni nuevas peticiones. La pestaña conserva su nombre accesible e
incluye la descripción «Cambios de saldo sin revisar» mientras hay aviso.

## Verificación local

- `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: verdes.
- `pnpm test`: 17 archivos y 174 pruebas verdes.
- `pnpm exec playwright test tests/e2e/balance-notification.spec.ts tests/e2e/participant-navigation.spec.ts`:
  siete pruebas Chromium verdes. Cubren SSE, ausencia de pronóstico, reserva,
  victoria, derrota, reembolso, reversión/nueva liquidación, recargas, navegación,
  aislamiento por cuenta/edición, carga pendiente y almacenamiento indisponible.
- Posición y color del punto comprobados a 320, 390 y 1440 px; capturas móviles
  inspeccionadas con datos ficticios.

La prueba de navegación existente esperaba el texto «Actualizado», ausente en la
interfaz actual. Se sustituyó esa aserción obsoleta por la edición seleccionada;
se conservan las comprobaciones de perfil, clasificación y campeones. También se
normalizó un párrafo vacío de Torneo para que pase el formateador del repositorio.

Evidencia: [Saldo con aviso en móvil](../evidence/participant-balance-notification/mobile-390.png).
No se ejecutaron las suites de integración PostgreSQL ni otros milestones: el
cambio está limitado a presentación y al marcador local. Sin despliegue ni
pruebas en dispositivos físicos.
