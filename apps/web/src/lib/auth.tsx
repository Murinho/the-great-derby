import { SessionDTO } from "@derby/contracts/auth";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { HttpError, request } from "./http.js";
const originError =
  "Esta dirección no está autorizada para cambios. Abre la aplicación desde su dirección configurada.";
function clearIntents() {
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith("derby.intent:")) sessionStorage.removeItem(key);
  } catch {
    /* no storage */
  }
}
export function useSession() {
  const client = useQueryClient();
  useEffect(() => {
    const clear = () => {
      clearIntents();
      void client.cancelQueries();
      client.clear();
      client.setQueryData(["session"], null);
    };
    window.addEventListener("auth-lost", clear);
    return () => window.removeEventListener("auth-lost", clear);
  }, [client]);
  const result = useQuery({
    queryKey: ["session"],
    queryFn: async ({ signal }) => {
      try {
        return await request(
          "/api/auth/session",
          SessionDTO,
          "GET",
          undefined,
          signal,
        );
      } catch (e) {
        if (e instanceof HttpError && e.status === 401) return null;
        throw e;
      }
    },
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const previous = useRef<string | undefined>(undefined);
  const identity = result.data
    ? result.data.kind === "account"
      ? `account:${result.data.accountId}`
      : `family:${result.data.editionId}`
    : "anonymous";
  const sessionIdentity = `${identity}:${result.data?.expiresAt ?? ""}`;
  useEffect(() => {
    if (
      previous.current !== undefined &&
      !previous.current.startsWith("anonymous:") &&
      previous.current !== sessionIdentity
    ) {
      clearIntents();
      void client.cancelQueries({
        predicate: (q) => q.queryKey[0] !== "session",
      });
      client.removeQueries({
        predicate: (q) => q.queryKey[0] !== "session",
      });
    }
    previous.current = sessionIdentity;
  }, [client, sessionIdentity]);
  return result;
}
export function AuthSurface({
  mode,
  children,
  masthead,
}: {
  masthead?: (
    session: z.infer<typeof SessionDTO> | null | undefined,
  ) => ReactNode;
  mode: "player" | "admin" | "family";
  children?: ReactNode | ((logout: ReactNode) => ReactNode);
}) {
  const session = useSession(),
    client = useQueryClient();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [loginOutcomeUnknown, setLoginOutcomeUnknown] = useState(false);
  async function recheckSession() {
    const result = await session.refetch();
    if (result.isSuccess) {
      setError("");
      setLoginOutcomeUnknown(false);
    }
  }
  async function logout() {
    setPending(true);
    setError("");
    try {
      await request("/api/auth/logout", z.null(), "POST");
      clearIntents();
      await client.cancelQueries();
      client.clear();
      await session.refetch();
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 401))
        setError(
          e instanceof HttpError && e.code === "CSRF_REJECTED"
            ? originError
            : "No se pudo confirmar el cierre. Reconsulta tu sesión.",
        );
    } finally {
      setPending(false);
    }
  }
  const logoutControl = (
    <>
      <button
        className="auth-logout"
        type="button"
        disabled={pending}
        onClick={logout}
      >
        <svg
          className="auth-logout-icon"
          aria-hidden="true"
          focusable="false"
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M10 4H5a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h5M9 12h13m-5-5 5 5-5 5" />
        </svg>
        <span>Cerrar sesión</span>
      </button>
      {error && (
        <>
          <p role="alert">{error}</p>
          <button
            type="button"
            disabled={pending || session.isFetching}
            onClick={() => {
              setError("");
              void session.refetch();
            }}
          >
            Reconsultar sesión
          </button>
        </>
      )}
    </>
  );
  if (mode === "player")
    return (
      <div
        className={
          session.data ? "participant-experience" : "participant-access"
        }
      >
        {masthead?.(session.data)}
        {session.data ? (
          renderSurface()
        ) : (
          <div className="auth-content">{renderSurface()}</div>
        )}
      </div>
    );
  return (
    <>
      {masthead?.(session.data)}
      {renderSurface()}
    </>
  );

  // Presentation slot shares the existing session observer, including after
  // login clears the query cache. Authentication and recovery stay unchanged.
  function renderSurface() {
    if (session.isPending) return <p>Cargando sesión…</p>;
    if (session.isError)
      return (
        <>
          <p role="alert">No se pudo consultar tu sesión.</p>
          <button
            type="button"
            disabled={session.isFetching}
            onClick={() => void recheckSession()}
          >
            Reconsultar
          </button>
        </>
      );
    if (session.data) {
      const allowed =
        mode === "family"
          ? session.data.kind === "family_viewer"
          : mode !== "admin" ||
            (session.data.kind === "account" && session.data.role === "admin");
      if (allowed && mode === "family" && children)
        return (
          <>
            {typeof children === "function"
              ? children(logoutControl)
              : children}
          </>
        );
      if (allowed && mode === "admin" && typeof children === "function")
        return (
          <div
            key={`account:${session.data.kind === "account" ? session.data.accountId : ""}:${session.data.expiresAt}`}
          >
            {children(logoutControl)}
          </div>
        );
      if (allowed && mode === "player")
        return (
          <section className="participant-surface">
            <div
              key={
                session.data.kind === "account"
                  ? `account:${session.data.accountId}:${session.data.expiresAt}`
                  : `family:${session.data.editionId}:${session.data.expiresAt}`
              }
            >
              {typeof children === "function"
                ? children(logoutControl)
                : children}
            </div>
            <div className="participant-session">
              <p>Sesión activa en este navegador.</p>
              {logoutControl}
            </div>
          </section>
        );
      return (
        <section>
          <h2 className="auth-title">
            {mode === "admin"
              ? "Administración"
              : mode === "family"
                ? "Bienvenida familiar"
                : "Acceso de participantes"}
          </h2>
          <p>Sesión activa en este navegador.</p>
          {allowed ? (
            <div
              key={
                session.data.kind === "account"
                  ? `account:${session.data.accountId}:${session.data.expiresAt}`
                  : `family:${session.data.editionId}:${session.data.expiresAt}`
              }
            >
              {(typeof children === "function"
                ? children(logoutControl)
                : children) ?? (
                <p>
                  Sesión activa. Las funciones del torneo estarán disponibles en
                  próximas etapas.
                </p>
              )}
            </div>
          ) : (
            <p role="alert">
              {mode === "family"
                ? "TV requiere acceso familiar. Usa otro navegador o perfil e inicia la sesión familiar de la edición."
                : "No tienes permiso para administrar cuentas."}
            </p>
          )}
          {logoutControl}
        </section>
      );
    }
    return (
      <section>
        <h2 className="auth-title">
          {mode === "admin"
            ? "Acceso de administración"
            : mode === "family"
              ? "Acceso familiar a TV"
              : "Acceso de participantes"}
        </h2>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (pending) return;
            setPending(true);
            setError("");
            setLoginOutcomeUnknown(false);
            const form = event.currentTarget,
              data = new FormData(form);
            try {
              const body =
                mode === "family"
                  ? {
                      editionId: Number(data.get("editionId")),
                      accessKey: String(data.get("secret")),
                    }
                  : {
                      accessCode: String(data.get("accessCode")),
                      pin: String(data.get("secret")),
                    };
              const value = await request(
                mode === "family"
                  ? "/api/auth/family-login"
                  : "/api/auth/login",
                SessionDTO,
                "POST",
                body,
              );
              form.reset();
              clearIntents();
              await client.cancelQueries();
              client.clear();
              client.setQueryData(["session"], value);
            } catch (e) {
              const unknown = !(e instanceof HttpError) || e.status >= 500;
              setLoginOutcomeUnknown(unknown);
              setError(
                unknown
                  ? "Resultado desconocido por un problema de red. Reconsulta la sesión antes de repetir."
                  : e instanceof HttpError && e.code === "RATE_LIMITED"
                    ? "Demasiados intentos. Espera antes de volver a intentar."
                    : e instanceof HttpError && e.code === "CSRF_REJECTED"
                      ? originError
                      : "Acceso rechazado. Verifica tus credenciales.",
              );
            } finally {
              setPending(false);
            }
          }}
        >
          {mode === "family" ? (
            <label>
              Edición
              <input name="editionId" type="number" min="1" required />
            </label>
          ) : (
            <label>
              Código de acceso
              <input
                name="accessCode"
                required
                minLength={10}
                maxLength={10}
                autoComplete="off"
                autoCapitalize="characters"
              />
            </label>
          )}
          <label>
            {mode === "player" ? "PIN" : "Credencial"}
            <input
              name="secret"
              type="password"
              inputMode={mode === "player" ? "numeric" : "text"}
              required
              maxLength={128}
              autoComplete="off"
            />
          </label>
          <button type="submit" disabled={pending}>
            {pending ? "Verificando…" : "Entrar"}
          </button>
        </form>
        {error && <p role="alert">{error}</p>}
        {error && loginOutcomeUnknown && (
          <button
            type="button"
            disabled={pending || session.isFetching}
            onClick={() => void recheckSession()}
          >
            Reconsultar sesión
          </button>
        )}
      </section>
    );
  }
}
