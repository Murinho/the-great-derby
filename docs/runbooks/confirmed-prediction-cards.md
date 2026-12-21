# Tarjetas de pronóstico confirmado

`ConfirmedPrediction` comparte presentación entre el comprobante de una nueva
confirmación («Pronóstico confirmado») y la consulta de una apuesta guardada
(«Ya tienes un pronóstico»). La tarjeta conserva únicamente estado pendiente,
nombre elegido, importe apostado, poder seleccionado opcional y retorno posible.
Reutiliza paleta, fuente serif, panel, badge y formato DC existentes; no usa la
imagen de referencia como interfaz ni sus nombres/importes como datos.

Los campos económicos proceden de la misma apuesta confirmada. El contrato no
expone un campo de retorno posible: se usa `predictionPreview` con amount,
multiplierCents congelado y powerFactor de esa apuesta, igual que la liquidación
del servidor. El cálculo BigInt incluye el stake y aplica el poder a la ganancia
neta antes del floor. No depende del inventario de poderes ni del momio mostrado.

Un snapshot privado posterior prevalece sobre el recibo original. Al liquidar o
reembolsar se muestra la tarjeta de resultado existente; si llega primero el estado
público terminal, se espera la actualización privada sin anunciar un pronóstico
pendiente. Volver a la vista o recargar usa el título de consulta. El selector,
envío, errores, conciliación, protección contra duplicados y SSE se conservan.

## Verificación local

- `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: verdes.
- `pnpm test`: 14 archivos, 129 pruebas verdes.
- `pnpm test:e2e:m04`: cuatro pruebas Chromium. Incluye envíos reales propios y
  delegados, respuesta perdida/recuperación, no poder/×2/×3 y cierre durante revisión.
- `E2E_BROWSER=webkit pnpm test:e2e:m04 confirmed-prediction.spec.ts`: tres pruebas
  de presentación y lifecycle con lecturas simuladas; no prueba login WebKit.
- Refresco/revisita, importes con redondeo final, inventario distinto al poder
  guardado, ganado/perdido/reembolso/anulación y regreso a pendiente por rollback.
- Capturas inspeccionadas en móvil y escritorio. Sin scroll horizontal a
  320/390/1440 px, nombres sin espacios, importes de 268 dígitos y zoom 200%.

Evidencia con datos ficticios:
[confirmación escritorio](../evidence/confirmed-prediction/submitted-desktop.png),
[confirmación móvil](../evidence/confirmed-prediction/submitted-mobile.png),
[consulta móvil 320 px](../evidence/confirmed-prediction/existing-mobile.png).

No se probaron dispositivos físicos ni se ejecutó despliegue. Los cambios no
requieren migraciones, contratos nuevos ni cambios en liquidación.
