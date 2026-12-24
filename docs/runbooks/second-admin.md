# Segundo administrador

`auth:promote-admin` concede el rol admin a una cuenta participante existente.
El mismo usuario puede seguir jugando: no necesita otra cuenta ni inscripción.
No cambia participant_id, roster, wallets, apuestas, Elo, bracket ni resultados.
El código de acceso se conserva; el PIN anterior se sustituye por una credencial
aleatoria de 32 caracteres. Sus sesiones previas quedan revocadas. El admin que
concede acceso conserva su cuenta y sus sesiones del navegador.

## Alcance

Admin es global: permite administrar todas las ediciones y controlar cuentas de
otros admins. No hay propietario superior, admin por edición, rol solo preparación
ni caducidad automática del rol. Las guardas de torneo siguen aplicándose.
La expiración de sesión admin a las 24 horas no elimina su rol.

No se añadió endpoint público, migración ni cambio de reglas competitivas.
`auth:bootstrap-admin` sigue limitado al primer admin de una base.

## Preparación

Usar una terminal privada interactiva, sin grabación ni redirección de salida,
en una máquina confiable con acceso a la base de la aplicación del evento.
Se requieren Node 26.13.1 y pnpm 10.34.10, el checkout que contiene este comando
y sus dependencias. El contenedor runtime del Dockerfile no incluye el checkout,
pnpm ni tsx: este comando se ejecuta desde tooling del checkout, como las migraciones.
No necesita desplegar una imagen, detener el servidor ni aplicar migraciones.

Desde la raíz del repositorio:

```sh
pnpm install --frozen-lockfile
pnpm build
```

Configurar mediante el mecanismo privado del entorno:

- DATABASE_URL: conexión alcanzable con el rol runtime de la base que sirve la app
  del evento. No usar la base local si se quiere cambiar la app publicada.
- APP_ORIGIN, AUTH_HMAC_KEY, AUTH_PEPPER y FAMILY_ACCESS_KEY: exactamente los valores
  que usa esa aplicación. NODE_ENV debe corresponder al entorno.

No generar secretos auth nuevos ni usar MIGRATION_DATABASE_URL para este comando.
No pegar secretos en el chat, argumentos de shell, historial o repositorio.
La autenticación del admin actual comprueba que su código y credencial funcionan
con la base y las claves HMAC/pepper elegidas. La dirección mostrada es la
configuración APP_ORIGIN; no prueba por sí sola qué base usa el servidor publicado.

## Ejecución

Si la configuración correcta ya está en el entorno o en el `.env` privado local:

```sh
pnpm auth:promote-admin
```

Para mantener una configuración de mantenimiento separada de la local, usar un
archivo privado fuera del repositorio, con permisos solo para su propietario:

```sh
pnpm exec tsx --env-file=/ruta/privada/derby-evento.env scripts/promote-admin.ts
```

Sustituir esa ruta por el archivo real. Como en Node, las variables ya exportadas
en el proceso tienen precedencia sobre el archivo: comprobar que no correspondan
a otro entorno. No imprimirlas para comprobarlas ni compartir el archivo.

1. Verificar el destino mostrado y la configuración de la base elegida.
2. Introducir el código y la credencial del administrador actual. La entrada está
   oculta y no se conserva en historial de readline.
3. Introducir el código de acceso del participante que recibirá el rol.
4. Comprobar nombre, ID de participante e ID de cuenta mostrados. Ante cualquier
   duda, cancelar; nombres repetidos son válidos y no identifican una cuenta.
5. Escribir exactamente `PROMOVER N`, donde N es el ID de cuenta mostrado.
6. Solo tras «Promoción confirmada», entregar en privado el código conservado y la
   nueva credencial. Guardar la credencial en un gestor privado, no en documentación.
7. El nuevo admin abre `/admin` en la aplicación del evento e inicia sesión con
   ese código y la nueva credencial. Para jugar, abre `/` en el mismo navegador:
   conserva la misma sesión y su inscripción. La pantalla de acceso participante
   ofrece teclado numérico; iniciar por `/admin` permite introducir la credencial
   completa. El PIN antiguo ya no funciona.
8. Comprobar que ve la edición existente y su participación original. Cerrar el
   acceso y conservar el incidente si no coincide con el entorno previsto.

La sesión creada para autenticar el comando se cierra al terminar, también al
cancelar. Si no puede confirmarse su cierre se informa; esa sesión expira a las
24 horas o puede revocarse desde los controles de cuenta existentes.

## Resultado incierto y recuperación

No repetir a ciegas tras perder la conexión o la pantalla de entrega. Consultar
el rol con el mismo entorno y los mismos códigos usando:

```sh
pnpm auth:promote-admin --check
```

Si se usó archivo separado, añadir `--check` al comando tsx correspondiente.
Este modo muestra identidad, rol actual y disponibilidad; no cambia el rol ni
las credenciales del objetivo. El directorio web no muestra una etiqueta de rol,
por eso la comprobación se hace con el comando.

- Si ya tiene rol admin, la promoción quedó aplicada. Si se perdió la credencial,
  restablecerla desde los controles existentes del directorio. La UI genera la
  credencial apropiada al rol admin. No se puede recuperar texto plano.
- Si sigue player, comprobar en el entorno confiable que la operación anterior
  ya terminó antes de intentar de nuevo. Una lectura anterior al commit no
  demuestra que no se aplicará.
- Un intento sobre una cuenta ya admin se rechaza sin rotar su credencial.
  Dos promociones concurrentes del mismo objetivo tienen un único ganador.

El comando bloquea cuentas en orden determinista, revalida sesión/rol del actor,
exige objetivo player habilitado con el mismo código confirmado, y confirma rol,
hash, versión de credenciales, revocación y auditoría en una sola transacción.
No entrega credenciales si COMMIT falla. La auditoría guarda actor y cuenta
objetivo con acción `account.promoted_to_admin`, sin secretos.

Para cortar todo acceso del primo, deshabilitar su cuenta desde el directorio;
esto también impide jugar. Revocar sesiones solo cierra las sesiones existentes:
puede volver a entrar con sus credenciales. No existe todavía comando de
degradación a player; no se promete acceso admin temporal con esta operación.

## Verificación local

Pruebas en `tests/integration/auth-cases.ts` y fixture de terminal privada en
`tests/fixtures/maintenance-pty.py`. Ejecutar únicamente en una base descartable
dedicada terminada en `_test`; el arnés de integración elimina schemas.
Se cubren identidad/roster/wallet preservados, participación y acceso admin en
otra edición, PIN antiguo rechazado, sesiones revocadas, actor no autorizado,
cuenta deshabilitada, código incorrecto, reintento, concurrencia, rollback de
COMMIT y terminal (entrada oculta, cancelación, entrega y cierre de sesión).

Evidencia local de esta entrega:

- `pnpm build`, `pnpm lint`, `pnpm format:check` y `pnpm typecheck`: correctos.
  Build conserva los avisos existentes de anotaciones PURE de Zod/Rollup.
- `pnpm test`: 227 pruebas correctas.
- `pnpm test:integration`, con TEST_DATABASE_URL explícita sobre el PostgreSQL
  descartable local de Compose (puerto 5433, base derby_test): 204 pruebas correctas.
- Tras añadir el modo `--check`, se repitieron las seis pruebas de promoción
  (incluida terminal real con consultas de rol antes y después), build, lint,
  formato y tipos: correctos.
- No se ejecutaron E2E ni build Docker: la entrega cambia tooling de mantenimiento,
  sin cambios de UI, contratos HTTP ni imagen runtime. La terminal sí se probó
  con pseudo-TTY real, además de PostgreSQL real.
- No se accedió a la base publicada, no se promovió una cuenta real y no se
  desplegó. La ejecución contra el entorno del evento queda a cargo del operador
  con la configuración correcta.
