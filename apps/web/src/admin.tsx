import {
  AccountDTO,
  Confirmation,
  type CreateParticipantInput,
  DEFAULT_CHARACTER,
  DirectoryDTO,
  type ParticipantDTO as Participant,
  ParticipantDTO,
  ProfileInput,
} from "@derby/contracts/auth";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { CharacterEditor, characterFromForm } from "./character.js";
import { AuthSurface, useSession } from "./lib/auth.js";
import { credentials } from "./lib/credentials.js";
import { HttpError, request } from "./lib/http.js";

type Intent =
  | { kind: "create"; body: z.infer<typeof CreateParticipantInput> }
  | {
      kind: "reset";
      target: Participant;
      body: { pin: string; accessCode?: string };
    }
  | { kind: "profile"; target: Participant; body: z.infer<typeof ProfileInput> }
  | { kind: "availability"; target: Participant; enabled: boolean }
  | { kind: "revoke"; target: Participant };
type Outcome =
  | "idle"
  | "pending"
  | "unknown"
  | "reconciled"
  | "found"
  | "absent"
  | "confirmed";
function Directory() {
  const client = useQueryClient();
  const mounted = useRef(false),
    lifetime = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.abort();
    };
  }, []);
  function scopedRequest<T>(
    path: string,
    schema: z.ZodType<T>,
    method = "GET",
    body?: unknown,
  ) {
    return request(path, schema, method, body, lifetime.current.signal);
  }

  const session = useSession();
  const identity =
    session.data?.kind === "account"
      ? `account:${session.data.accountId}`
      : "anonymous";
  const [search, setSearch] = useState(""),
    [selected, setSelected] = useState<Participant | null>(null),
    [secrets, setSecrets] = useState<ReturnType<typeof credentials> | null>(
      null,
    ),
    [delivery, setDelivery] = useState<{
      pin: string;
      accessCode?: string;
    } | null>(null),
    [outcome, setOutcome] = useState<Outcome>("idle"),
    [message, setMessage] = useState(""),
    [found, setFound] = useState<Participant | null>(null);
  // This component is unmounted on auth loss. Intent and plaintext never enter Query caches.
  const intent = useRef<Intent | null>(null),
    busy = useRef(false);
  const list = useQuery({
    queryKey: ["participants", identity],
    queryFn: ({ signal }) =>
      request(
        "/api/admin/participants",
        DirectoryDTO,
        "GET",
        undefined,
        signal,
      ),
    retry: false,
  });
  const blocked =
    outcome === "pending" ||
    outcome === "unknown" ||
    outcome === "reconciled" ||
    outcome === "found" ||
    outcome === "absent";
  function choose(value: Participant | null) {
    if (blocked) return;
    setSelected(value);
    setSecrets(null);
    setDelivery(null);
    intent.current = null;
    setOutcome("idle");
    setMessage("");
  }
  async function refresh() {
    return client.invalidateQueries({ queryKey: ["participants"] });
  }
  function confirmed(operation: Intent, result?: Participant) {
    if (!mounted.current) return;
    setOutcome("confirmed");
    setMessage("Operación confirmada.");
    if (operation.kind === "create") {
      setDelivery({
        accessCode: operation.body.accessCode,
        pin: operation.body.pin,
      });
      setSelected(result ?? null);
    }
    if (operation.kind === "reset") setDelivery(operation.body);
    if (operation.kind === "profile" && result) setSelected(result);
    if (operation.kind === "availability") setSelected(null);
    setSecrets(null);
    intent.current = null;
    void refresh();
  }
  async function submit(operation: Intent) {
    if (busy.current) return;
    busy.current = true;
    intent.current = operation;
    setOutcome("pending");
    setDelivery(null);
    setMessage("");
    try {
      const id =
        "target" in operation ? operation.target.account?.id : undefined;
      switch (operation.kind) {
        case "create": {
          const result = await scopedRequest(
            "/api/admin/participants",
            ParticipantDTO,
            "POST",
            operation.body,
          );
          confirmed(operation, result);
          break;
        }
        case "profile": {
          const result = await scopedRequest(
            `/api/admin/participants/${operation.target.id}`,
            ParticipantDTO,
            "PATCH",
            operation.body,
          );
          confirmed(operation, result);
          break;
        }
        case "reset":
          await scopedRequest(
            `/api/admin/accounts/${id}/reset-credentials`,
            Confirmation,
            "POST",
            operation.body,
          );
          confirmed(operation);
          break;
        case "availability":
          await scopedRequest(
            `/api/admin/accounts/${id}`,
            AccountDTO,
            "PATCH",
            {
              enabled: operation.enabled,
            },
          );
          confirmed(operation);
          break;
        case "revoke":
          await scopedRequest(
            `/api/admin/accounts/${id}/revoke-sessions`,
            Confirmation,
            "POST",
          );
          confirmed(operation);
          break;
      }
    } catch (e) {
      if (e instanceof HttpError && e.status < 500) {
        intent.current = null;
        setOutcome("idle");
        setMessage("Solicitud rechazada. Revisa los datos y permisos.");
      } else {
        setOutcome("unknown");
        setMessage(
          "Resultado desconocido. No repitas la escritura sin conciliar.",
        );
      }
    } finally {
      busy.current = false;
    }
  }
  async function reconcile() {
    const operation = intent.current;
    if (!operation || busy.current) return;
    busy.current = true;
    setMessage("Consultando estado autoritativo…");
    try {
      if (operation.kind === "create") {
        const participant = await scopedRequest(
          "/api/admin/participants/lookup",
          ParticipantDTO,
          "POST",
          { accessCode: operation.body.accessCode },
        );
        const expected = ProfileInput.parse({
            defaultDisplayName: operation.body.defaultDisplayName,
            defaultNickname: operation.body.defaultNickname,
            defaultCharacter: operation.body.defaultCharacter,
          }),
          actual = ProfileInput.parse({
            defaultDisplayName: participant.defaultDisplayName,
            defaultNickname: participant.defaultNickname,
            defaultCharacter: participant.defaultCharacter,
          });
        if (
          JSON.stringify(expected) !== JSON.stringify(actual) ||
          participant.account?.role !== "player"
        ) {
          setMessage(
            "El código corresponde a otro perfil. No entregues estas credenciales. Revisa la identidad en el directorio.",
          );
          return;
        }
        setFound(participant);
        setOutcome("found");
        setMessage(
          "Identidad encontrada por código exacto. Verifica nombre y apodo antes de entregar en privado.",
        );
      } else {
        const rows = await scopedRequest(
          "/api/admin/participants",
          DirectoryDTO,
        );
        if (!mounted.current) return;
        client.setQueryData(["participants", identity], rows);
        const target = rows.find((p) => p.id === operation.target.id);
        if (!target || target.account?.id !== operation.target.account?.id) {
          setMessage(
            "No se pudo conciliar la identidad objetivo. No repitas la operación.",
          );
          return;
        }
        setSelected(target);
        setOutcome("reconciled");
        setMessage(
          operation.kind === "reset"
            ? "Cuenta reconsultada. Esto no confirma el PIN anterior. Puedes descartarlo y confirmar un nuevo restablecimiento con credenciales nuevas."
            : "Estado reconsultado. Revisa el perfil y disponibilidad. Puedes finalizar sin afirmar el resultado anterior o confirmar explícitamente la acción otra vez.",
        );
      }
    } catch (e) {
      if (
        operation.kind === "create" &&
        e instanceof HttpError &&
        e.status === 404
      )
        setOutcome("absent");
      setMessage(
        e instanceof HttpError && e.status === 404
          ? "Aún no se encuentra la identidad. La solicitud original puede seguir en curso. Vuelve a consultar; no se reintenta automáticamente."
          : "No se pudo conciliar. Conserva esta pantalla y vuelve a consultar.",
      );
    } finally {
      busy.current = false;
    }
  }
  const noMatch = list.data?.filter((p) =>
    `${p.defaultDisplayName} ${p.defaultNickname ?? ""}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  return (
    <div>
      <h3>Participantes y cuentas</h3>
      <label>
        Buscar por nombre o apodo
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      <button
        type="button"
        disabled={outcome === "pending"}
        onClick={() => void list.refetch()}
      >
        Reconsultar directorio
      </button>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (blocked || busy.current) return;
          busy.current = true;
          const form = event.currentTarget,
            code = String(new FormData(form).get("code"));
          try {
            const participant = await scopedRequest(
              "/api/admin/participants/lookup",
              ParticipantDTO,
              "POST",
              { accessCode: code },
            );
            choose(participant);
            form.reset();
          } catch {
            setMessage("No se encontró la identidad o no se pudo consultar.");
          } finally {
            busy.current = false;
          }
        }}
      >
        <label>
          Código exacto privado
          <input
            name="code"
            required
            minLength={10}
            maxLength={10}
            autoComplete="off"
          />
        </label>
        <button type="submit" disabled={blocked}>
          Buscar código
        </button>
      </form>
      {list.isPending ? (
        <p>Cargando directorio…</p>
      ) : list.isError ? (
        <p role="alert">No se pudo cargar el directorio.</p>
      ) : (
        <ul>
          {noMatch?.map((participant) => (
            <li key={participant.id}>
              <button
                type="button"
                disabled={blocked}
                onClick={() => choose(participant)}
              >
                {participant.defaultDisplayName} ·{" "}
                {participant.defaultNickname ?? "Sin apodo"} · #{participant.id}
              </button>{" "}
              {participant.account
                ? participant.account.disabledAt
                  ? "Deshabilitada"
                  : "Habilitada"
                : "Sin cuenta"}
            </li>
          ))}
        </ul>
      )}
      {noMatch?.length === 0 && <p>No hay participantes que coincidan.</p>}
      <button type="button" disabled={blocked} onClick={() => choose(null)}>
        Nuevo participante
      </button>
      <form
        key={
          selected
            ? `${selected.id}:${selected.defaultDisplayName}:${selected.defaultNickname}:${JSON.stringify(selected.defaultCharacter)}`
            : "new"
        }
        onSubmit={(event) => {
          event.preventDefault();
          if (blocked) return;
          const data = new FormData(event.currentTarget),
            result = ProfileInput.safeParse({
              defaultDisplayName: String(data.get("name")),
              defaultNickname: String(data.get("nickname")).trim() || null,
              defaultCharacter: characterFromForm(data),
            });
          if (!result.success) {
            setMessage("Revisa nombre, apodo y personaje.");
            return;
          }
          if (selected)
            void submit({
              kind: "profile",
              target: selected,
              body: result.data,
            });
          else if (secrets)
            void submit({
              kind: "create",
              body: { ...result.data, ...secrets },
            });
        }}
      >
        <fieldset disabled={blocked}>
          <legend>
            {selected ? "Editar perfil permanente" : "Crear participante"}
          </legend>
          <label>
            Nombre
            <input
              name="name"
              defaultValue={selected?.defaultDisplayName ?? ""}
              maxLength={80}
              required
            />
          </label>
          <label>
            Apodo
            <input
              name="nickname"
              defaultValue={selected?.defaultNickname ?? ""}
              maxLength={40}
            />
          </label>
          <CharacterEditor
            initial={selected?.defaultCharacter ?? DEFAULT_CHARACTER}
          />
          {!selected && (
            <button
              type="button"
              disabled={!!delivery}
              onClick={() => setSecrets(credentials())}
            >
              Generar credenciales
            </button>
          )}
          <button
            type="submit"
            disabled={!selected && (!secrets || !!delivery)}
          >
            {selected ? "Guardar perfil" : "Crear cuenta"}
          </button>
        </fieldset>
      </form>
      {selected?.account && (
        <div>
          <h3>Cuenta #{selected.account.id}</h3>
          <button
            type="button"
            disabled={blocked}
            onClick={() =>
              void submit({
                kind: "availability",
                target: selected,
                enabled: !!selected.account?.disabledAt,
              })
            }
          >
            {selected.account.disabledAt
              ? "Habilitar cuenta"
              : "Deshabilitar cuenta"}
          </button>
          <button
            type="button"
            disabled={blocked}
            onClick={() => {
              if (window.confirm("¿Revocar todas las sesiones de esta cuenta?"))
                void submit({ kind: "revoke", target: selected });
            }}
          >
            Revocar sesiones
          </button>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!secrets || blocked) return;
              const replace =
                new FormData(event.currentTarget).get("replace") === "on";
              void submit({
                kind: "reset",
                target: selected,
                body: {
                  pin: secrets.pin,
                  ...(replace ? { accessCode: secrets.accessCode } : {}),
                },
              });
            }}
          >
            <fieldset disabled={blocked}>
              <legend>Restablecer credenciales</legend>
              <label>
                <input type="checkbox" name="replace" />
                Reemplazar también el código perdido
              </label>
              <button
                type="button"
                disabled={!!delivery}
                onClick={() =>
                  setSecrets(credentials(selected.account?.role === "admin"))
                }
              >
                Generar nuevo PIN
              </button>
              <button type="submit" disabled={!secrets || !!delivery}>
                Confirmar restablecimiento
              </button>
            </fieldset>
          </form>
        </div>
      )}
      {outcome === "unknown" && (
        <aside>
          <h3>Resultado desconocido</h3>
          <p>
            Las escrituras están bloqueadas. Reconsultar el directorio no
            confirma esta operación.
          </p>
          <button type="button" onClick={() => void reconcile()}>
            Conciliar operación
          </button>
        </aside>
      )}
      {outcome === "absent" && (
        <aside>
          <h3>Alta aún no encontrada</h3>
          <button type="button" onClick={() => void reconcile()}>
            Volver a conciliar
          </button>
          <button
            type="button"
            onClick={() => {
              const operation = intent.current;
              if (
                operation?.kind === "create" &&
                window.confirm(
                  "¿Repetir explícitamente el alta con el mismo código? La solicitud anterior podría seguir en curso.",
                )
              )
                void submit(operation);
            }}
          >
            Confirmar repetición del alta
          </button>
        </aside>
      )}
      {outcome === "found" && found && (
        <aside>
          <h3>Revisar identidad recuperada</h3>
          <p>
            {found.defaultDisplayName} · {found.defaultNickname ?? "Sin apodo"}{" "}
            · #{found.id}
          </p>
          <button
            type="button"
            onClick={() => {
              const operation = intent.current;
              if (operation?.kind === "create") confirmed(operation, found);
              setFound(null);
            }}
          >
            Confirmar identidad y entrega privada
          </button>
        </aside>
      )}
      {outcome === "reconciled" && (
        <aside>
          <h3>Revisión tras resultado desconocido</h3>
          <button
            type="button"
            onClick={() => {
              const operation = intent.current;
              if (!operation || operation.kind === "create") return;
              if (
                !window.confirm(
                  "¿Confirmar una nueva operación? El resultado anterior permanece desconocido.",
                )
              )
                return;
              if (operation.kind === "reset") {
                const next = credentials(
                  operation.target.account?.role === "admin",
                );
                void submit({
                  ...operation,
                  body: {
                    pin: next.pin,
                    ...(operation.body.accessCode
                      ? { accessCode: next.accessCode }
                      : {}),
                  },
                });
              } else void submit(operation);
            }}
          >
            Confirmar nueva operación
          </button>
          <button
            type="button"
            onClick={() => {
              intent.current = null;
              setSecrets(null);
              setOutcome("idle");
              setMessage(
                "Estado reconsultado. Operación anterior sin confirmación; credenciales descartadas.",
              );
            }}
          >
            Finalizar revisión sin repetir
          </button>
        </aside>
      )}
      {delivery && (
        <aside>
          <h3>Entrega privada única</h3>
          {delivery.accessCode ? (
            <p>Código de acceso: {delivery.accessCode}</p>
          ) : (
            <p>Se conserva el código anterior.</p>
          )}
          <p>PIN: {delivery.pin}</p>
          <p>Entrega en privado. No se puede recuperar después.</p>
          <button
            type="button"
            onClick={() => {
              setDelivery(null);
              setSecrets(null);
            }}
          >
            Ocultar y descartar
          </button>
        </aside>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
export default function Admin() {
  return (
    <AuthSurface mode="admin">
      <Directory />
    </AuthSurface>
  );
}
