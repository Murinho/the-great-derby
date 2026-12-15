# M02 — Trabajo inicial, 2026-12-15

**Estado: incompleto. No satisface el Definition of Done de M02.**

## Alcance implementado

Rama `feat/m02-auth-accounts`, creada desde `origin/main` en el merge M01
`138a4fa22ae0b50e0efef0ac2042f46483a56a17`. Árbol inicial limpio.
Se recuperaron ocho fuentes relevantes de Notion sin modificarlas.

Base criptográfica aislada: códigos individuales uniformes mediante randomInt,
PIN string de seis dígitos, secretos fuertes, tokens opacos de 32 bytes,
HMAC-SHA256 de códigos y SHA-256 de tokens. Argon2id asíncrono nativo de Node
26.13.1, 19456 KiB, t=2, p=1, salts independientes de 16 bytes y pepper separado.
Cuatro operaciones simultáneas por instancia; exceso rechazado inmediatamente.
La composición futura debe compartir una sola instancia entre todas las rutas.
Formato PHC fijo; parámetros diferentes se rechazan. No primitivas propias.

Contratos iniciales estrictos disponibles en `@derby/contracts/auth`: login,
familia, perfiles, catálogo mínimo v1 y fallback, directorio, cuentas y SessionDTO
discriminado. No están conectados a rutas. Login admite credencial de admin;
el servicio pendiente debe validar la política según el rol persistido.

## Endpoints y permisos

Continúan implementados únicamente los dos health endpoints de M01.
Los once endpoints M02, sus permisos, persistencia y mappers **están pendientes**.
No se afirma autenticación operativa ni seguridad integral validada.

## Seguridad y procedimientos pendientes

Faltan bootstrap interactivo transaccional, rotación familiar, cookies seguras,
Origin, sesiones persistentes, autorización bajo locks, rate limits por identidad/IP,
auditoría y administración de credenciales. No se deben usar estas piezas aisladas
como sistema de autenticación ni introducir credenciales reales.
No se implementaron UI, limpieza de caché ni conciliación de resultados ambiguos.
No se cambiaron permisos runtime, esquema, migraciones ni datos.

## Dependencias y configuración

Sin dependencias nuevas ni cambios de entorno. Se añadió el subpath de exports
`@derby/contracts/auth`. La API nativa se comprobó contra tipos instalados y
https://nodejs.org/api/crypto.html#cryptoargon2algorithm-parameters-callback.

## Verificaciones ejecutadas

- `pnpm install --frozen-lockfile`: correcto.
- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: correctos.
- `pnpm test`: siete pruebas pasan, tres originales y cuatro nuevas.
- `pnpm build`: correcto.
- `pnpm test:integration` con base dedicada `derby_test`: cinco pruebas M01 pasan.
- `pnpm test:e2e`: tres pruebas de shells M01 pasan.
- `pnpm db:generate`: sin cambios de esquema.
- `docker build -t derby:m02-foundation .`: correcto; antes de añadir el subpath
  de exports, sin smoke de esa imagen. Rebuild y smoke finales pendientes.
- `git diff --check`: correcto.

Las pruebas nuevas comprueban formatos, lookup HMAC, salts, pepper, PIN con ceros,
verificación real Argon2id, rechazo de quinta operación y liberación de capacidad,
inyección de rol, catálogo y discriminación de sesión familiar.
No hay pruebas PG/E2E de autenticación; los resultados M01 no las sustituyen.

Medición puntual local del módulo compilado: cuatro hashes concurrentes en 19 ms;
RSS antes 13 MiB, después 90 MiB, maxRSS reportado 119 MiB. Una sola ejecución,
sin muestreo durante operación ni prueba sostenida. No es benchmark de producción
ni demuestra límites de memoria bajo tráfico o en el contenedor.

## Setup y revisión manual

El bootstrap README sigue describiendo M01. `pnpm build` y `pnpm test` permiten
reproducir las comprobaciones de estas piezas. Las rutas web siguen siendo shells.
No hay procedimiento de entrega de credenciales utilizable todavía.

## Definition of Done y handoff

- [x] Base M01 actualizada y fuentes relevantes consultadas.
- [x] Base criptográfica con verificación unitaria real.
- [x] Borrador ejecutable de contratos y catálogo mínimo.
- [ ] Once rutas, servicios/persistencia/mappers transaccionales.
- [ ] Sesiones, permisos, cookies, Origin, backoff y auditoría.
- [ ] Bootstrap seguro y mantenimiento familiar.
- [ ] Interfaces completas participante/admin/TV.
- [ ] Pruebas PG concurrentes y E2E completas M02.
- [ ] Revisión integral de seguridad y Docker smoke final.

M03 no habilitado. Sin push, merge, deployment, gastos o modificaciones a Notion.
No hay bloqueo externo identificado; permanece trabajo de implementación M02.
