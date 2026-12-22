# Acceso local por LAN con HTTPS

La aplicación permite un único origen canónico en APP_ORIGIN. Protocolo, host y
puerto deben coincidir exactamente con la dirección del navegador. Una sesión
previa puede permitir lecturas desde otra dirección, pero las escrituras rechazan
el Origin incorrecto con CSRF_REJECTED. No cambiar APP_ORIGIN a localhost si se
quiere conservar el acceso desde otros dispositivos por la IP de la computadora.

## Arranque del entorno LAN existente

Desde la raíz del proyecto, mantener dos terminales abiertas:

```sh
# Terminal 1: backend y Vite.
pnpm dev
```

```sh
# Terminal 2: proxy HTTPS local existente, si aún no está corriendo.
caddy run --config private/phone/Caddyfile --adapter caddyfile
```

Abrir el origen HTTPS exacto configurado en `.env`, seguido de `/admin`, `/` o
`/tv`. Vite puede seguir escuchando solo en localhost: Caddy recibe conexiones LAN
y las proxifica a `localhost:5173`, que a su vez proxifica `/api` al backend.
No usar HTTP sobre la IP para sesiones con cookies Secure.

Si el proxy ya está escuchando en 8443, no iniciarlo una segunda vez. Ctrl+C en su
terminal lo detiene. No es necesario reiniciar el backend si APP_ORIGIN no cambió.
No recrear cuentas, sesiones, secretos de autenticación ni la base para corregir
una diferencia de origen.

## Si cambia la IP de la computadora

Comprobar la IP actual y actualizar coherentemente estos tres elementos:

1. APP_ORIGIN en `.env`: `https://<IP_LAN>:8443`, sin slash final.
2. Dirección del sitio en `private/phone/Caddyfile`: el mismo origen.
3. Certificado TLS: debe incluir la IP actual en Subject Alternative Names.

Con mkcert ya configurado, generar el certificado para la IP actual usando la
misma CA local. Guardar certificado y clave únicamente dentro de `private/phone/`
y hacer que la directiva `tls` del Caddyfile apunte a esos archivos. Conservar la
CA existente evita cambiar la confianza de dispositivos ya configurados.
Reiniciar backend después de cambiar APP_ORIGIN y reiniciar Caddy después de
cambiar su configuración o certificado.

Validar la configuración antes de arrancar:

```sh
caddy validate --config private/phone/Caddyfile --adapter caddyfile
```

Comprobar `/admin` mediante HTTPS con validación normal del certificado y desde
el dispositivo que se usará. Si un dispositivo no confía en la CA local, debe
configurarse allí la confianza de su certificado público; no omitir la validación
TLS ni compartir la clave privada de la CA. La carpeta `private/` está ignorada
por Git y Docker.

## Comprobación realizada en esta corrección

Se conservó el APP_ORIGIN HTTPS existente y se corrigieron el proxy apagado y su
IP antigua. Se emitió un certificado para la IP actual con la CA local existente.
`curl` devolvió 200 en `/admin` con verificación TLS correcta. Chromium, sin
ignorar errores de certificado, confirmó un contexto seguro y que una petición
POST vacía desde el origen configurado llega a validación de datos (400), sin
rechazo CSRF. La misma petición desde localhost sigue devolviendo 403, como debe.
No se enviaron credenciales ni se modificaron datos de participantes o torneo.
El acceso desde un teléfono físico queda por comprobar desde ese dispositivo.
