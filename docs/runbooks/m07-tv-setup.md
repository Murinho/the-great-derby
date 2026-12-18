# M07 — Local TV operation

1. Bootstrap the application using README and apply migrations with the migration
   role. Runtime continues using its restricted role. Never run test commands
   against the event or a development database with useful data.
2. In the admin browser, select the edition and open **Transmisión**. The large
   preview is official presentation state; **Consola actualizada** reports only
   this console's reconciled reads. It does not acknowledge a remote TV.
3. In a **separate browser/profile**, open `/tv` on the configured same origin and
   enter that edition's family access. The admin link contains no token and never
   transfers a session. An admin account opening TV sees instructions to use a
   separate family session. Family cannot read /me, admin, other editions or write.
4. Extend the desktop to a 16:9 display and move the TV browser there. Use local
   **Pantalla completa**. Controls appear on pointer/keyboard interaction and hide
   after four seconds; keyboard focus keeps them usable. Browser fullscreen can be
   used if the API is denied. Test viewing distance on the actual TV in M09.
5. Sound is off initially. Enable it deliberately and set the local slider if
   desired. Only the authoritative start boundary can sound. Keep an agreed verbal
   start signal available; autoplay/fullscreen permission can be denied.
6. Automatic follows competition. Race controls remain under **Control de carrera**.
   Manual scene buttons select presentation only. Review an eligible choice and use
   **Mostrar en TV**. **Omitir animación** uses neutral; **Repetir presentación**
   requires a current effective result. An authoritative phase change supersedes
   obsolete manual presentation.
7. On disconnection, read the labeled last state; unsafe new operations are blocked.
   Reconnect/focus consults official state. A corrected result interrupts the prior
   celebration. At 00:00, wait for the organizer; the display does not infer a winner.
   If TV cannot reconcile, use verbal communication and its neutral/static fallback,
   then **Consultar estado** or reload once connectivity returns.
8. For an uncertain command, use **Consultar comprobante**; a temporary 404 does not
   establish failure. Retry only the saved same intention. A stale rejection needs
   fresh review and a new explicit confirmation. Do not create replacement intents
   to work around timeouts.

## HTTPS browser rehearsal

For local WebKit Secure-cookie checks, run `pnpm exec tsx scripts/https-rehearsal.ts`
in one terminal. It creates a one-day self-signed localhost certificate in a
private temporary directory and streams HTTPS 3443 to the test server's HTTP 3100.
Then run:

```sh
E2E_ORIGIN=https://localhost:3443 E2E_BROWSER=webkit pnpm test:e2e:m07
```

Playwright alone ignores the rehearsal certificate. Cookie security and Origin
validation remain enabled; no certificate is installed or trusted by the machine.
Stop the proxy with Ctrl-C to delete its temporary key/certificate. Do not run
integration, E2E suites or Docker smoke concurrently on the same `_test` database.
Do not rebuild dist while an E2E server is running: static asset routes are
registered at startup and a changed bundle filename requires a fresh server.

Physical iPhone/Android/TV, family rehearsal, cloud measurements, remote CI,
backup/restore and deployment authorization remain separate M09 gates.
