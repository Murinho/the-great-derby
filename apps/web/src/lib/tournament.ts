import { OperationId, StateVersion } from "@derby/contracts";
import {
  AdminSnapshot,
  CommandReceipt,
  EditionSnapshot,
  EditionsDTO,
  Heartbeat,
  OperationDTO,
  SessionRevoked,
  StateChanged,
} from "@derby/contracts/tournament";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { z } from "zod";
import { HttpError, request } from "./http.js";
export const INTENT_PREFIX = "derby.intent:";
const Intent = z.strictObject({
  operationId: OperationId,
  path: z
    .string()
    .regex(
      /^\/api\/(admin\/editions(?:\/\d+(?:\/participants(?:\/\d+)?|\/bracket\/(?:generate|confirm|order)|\/(?:start|pause|resume|close)|\/matches\/\d+\/(?:present|open-betting|close-betting|delegated-bets|start-attempt|cancel-countdown|repeat|provisional-result|settle|void|reschedule|rollback))?)?|editions\/\d+\/(?:me\/profile|matches\/\d+\/bets))$/,
    ),
  method: z.enum(["POST", "PATCH", "DELETE"]),
  body: z.json().optional(),
  version: StateVersion.optional(),
});
export type Intent = z.infer<typeof Intent>;
export function useEditions(identity: string) {
  return useQuery({
    queryKey: ["editions", identity],
    queryFn: ({ signal }) =>
      request("/api/editions", EditionsDTO, "GET", undefined, signal),
    retry: false,
    staleTime: 15000,
  });
}
export function useSelectedEdition(identity: string) {
  const editions = useEditions(identity);
  const [params, setParams] = useSearchParams();
  const requested = Number(params.get("edition"));
  const selected =
    editions.data?.find((e) => e.id === requested) ?? editions.data?.[0];
  return {
    editions,
    id: selected?.id,
    select: (id: number) =>
      setParams({ edition: String(id) }, { replace: true }),
  };
}
type SnapshotRead = { state: EditionSnapshot; admin: AdminSnapshot | null };
/** Multiple readers share one query; only useEdition owns the SSE subscription. */
export function useEditionSnapshot(
  identity: string,
  id: number,
  admin: boolean,
) {
  const key = ["edition", identity, id, admin ? "admin" : "snapshot"];
  return useQuery({
    enabled: id > 0,
    queryKey: key,
    queryFn: async ({ signal }) => {
      if (admin) {
        const value = await request(
          `/api/admin/editions/${id}/snapshot`,
          AdminSnapshot,
          "GET",
          undefined,
          signal,
        );
        return { state: value.publicState, admin: value };
      }
      return {
        state: await request(
          `/api/editions/${id}/snapshot`,
          EditionSnapshot,
          "GET",
          undefined,
          signal,
        ),
        admin: null,
      };
    },
    structuralSharing: (oldValue, newValue) => {
      const previous = oldValue as SnapshotRead | undefined,
        next = newValue as SnapshotRead;
      return previous &&
        BigInt(previous.state.stateVersion) > BigInt(next.state.stateVersion)
        ? previous
        : next;
    },
    retry: false,
    staleTime: 15000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
}
export function useEdition(
  identity: string,
  id: number,
  admin: boolean,
  subscribe = true,
) {
  const client = useQueryClient(),
    highest = useRef(0n),
    [fresh, setFresh] = useState(false),
    last = useRef(0);
  const query = useEditionSnapshot(identity, id, admin);
  useEffect(() => {
    highest.current = 0n;
    last.current = 0;
    setFresh(false);
    let stopped = false,
      scheduled = false;
    if (id <= 0 || !subscribe) return;
    const source = new EventSource(`/api/editions/${id}/events`);
    function refresh() {
      if (scheduled || stopped) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (!stopped) {
          void client.invalidateQueries({
            queryKey: ["edition", identity, id],
          });
          if (admin)
            void client.invalidateQueries({
              queryKey: ["participants", identity],
            });
        }
      });
    }
    function version(raw: MessageEvent, heartbeat = false) {
      const parsed = (heartbeat ? Heartbeat : StateChanged).safeParse(
        JSON.parse(raw.data),
      );
      if (!parsed.success || parsed.data.editionId !== id) return;
      last.current = Date.now();
      setFresh(true);
      const incoming = BigInt(parsed.data.stateVersion);
      if (incoming > highest.current) {
        highest.current = incoming;
        refresh();
      }
    }
    source.addEventListener("state.changed", (event) => {
      try {
        version(event as MessageEvent);
      } catch {
        /* malformed event cannot replace state */
      }
    });
    source.addEventListener("heartbeat", (event) => {
      try {
        version(event as MessageEvent, true);
      } catch {
        /* next authoritative fetch recovers */
      }
    });
    source.addEventListener("session.revoked", (event) => {
      try {
        if (
          !SessionRevoked.safeParse(JSON.parse((event as MessageEvent).data))
            .success
        )
          return;
      } catch {
        return;
      }
      source.close();
      window.dispatchEvent(new Event("auth-lost"));
    });
    source.onopen = () => {
      last.current = Date.now();
      setFresh(true);
      refresh();
    };
    source.onerror = () => {
      setFresh(false);
      last.current = 0;
    };
    const foreground = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", foreground);
    const timer = setInterval(() => {
      if (Date.now() - last.current > 30000) {
        setFresh(false);
        refresh();
      }
    }, 2000);
    return () => {
      stopped = true;
      clearInterval(timer);
      source.close();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", foreground);
    };
  }, [client, identity, id, admin, subscribe]);
  useEffect(() => {
    if (!query.data) return;
    const version = BigInt(query.data.state.stateVersion);
    if (version > highest.current) highest.current = version;
    else if (version < highest.current && !query.isFetching)
      void query.refetch();
  }, [query]);
  return { ...query, fresh };
}
export function useCommand(
  actor: number,
  editionId: number,
  onConfirmed?: (receipt: CommandReceipt) => void,
) {
  const client = useQueryClient(),
    storageKey = `${INTENT_PREFIX}${actor}:${editionId}`;
  const [intent, setIntent] = useState<Intent | null>(() => {
    try {
      return Intent.parse(
        JSON.parse(sessionStorage.getItem(storageKey) ?? "null"),
      );
    } catch {
      return null;
    }
  });
  const [receipt, setReceipt] = useState<CommandReceipt | null>(null);
  const [status, setStatus] = useState<
      "idle" | "pending" | "confirmed" | "rejected" | "unknown"
    >(intent ? "unknown" : "idle"),
    [message, setMessage] = useState(
      intent
        ? "Intención pendiente de verificar. Consulta su comprobante."
        : "",
    );
  const busy = useRef(false),
    ambiguous = useRef(!!intent),
    lifetime = useRef(new AbortController());
  useEffect(() => () => lifetime.current.abort(), []);
  async function refresh() {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["editions"] }),
      client.invalidateQueries({ queryKey: ["edition"] }),
      client.invalidateQueries({ queryKey: ["participants"] }),
    ]);
  }
  function confirmed(receipt: CommandReceipt) {
    setReceipt(receipt);
    sessionStorage.removeItem(storageKey);
    setIntent(null);
    setStatus("confirmed");
    setMessage(
      `Operación confirmada (versión ${receipt.stateVersion}). Consultando estado vigente…`,
    );
    void refresh();
    onConfirmed?.(receipt);
  }
  async function send(value: Intent) {
    if (busy.current || !navigator.onLine) return;
    busy.current = true;
    setStatus("pending");
    setMessage("Pendiente de confirmación…");
    try {
      const receipt = await request(
        value.path,
        CommandReceipt,
        value.method,
        value.body,
        lifetime.current.signal,
        {
          "Idempotency-Key": value.operationId,
          ...(value.version ? { "If-Match": `"${value.version}"` } : {}),
        },
      );
      if (!lifetime.current.signal.aborted) confirmed(receipt);
    } catch (e) {
      if (lifetime.current.signal.aborted) return;
      if (
        ambiguous.current &&
        e instanceof HttpError &&
        [403, 404].includes(e.status)
      ) {
        setStatus("unknown");
        setMessage(
          "El permiso o recurso cambió. Esto no demuestra el resultado de la intención anterior; conserva el comprobante pendiente de verificar.",
        );
      } else if (e instanceof HttpError && e.status >= 400 && e.status < 500) {
        setStatus("rejected");
        setMessage(
          e.code === "STALE_COMMAND"
            ? "Rechazada: el estado cambió. Revisa los datos actualizados y confirma una intención nueva."
            : `Operación rechazada: ${e.code}`,
        );
        sessionStorage.removeItem(storageKey);
        setIntent(null);
        void refresh();
      } else {
        ambiguous.current = true;
        setStatus("unknown");
        setMessage(
          "Resultado desconocido. Consulta el comprobante antes de repetir.",
        );
      }
    } finally {
      busy.current = false;
    }
  }
  async function submit(
    path: string,
    method: Intent["method"],
    body?: unknown,
    version?: string,
  ) {
    if (busy.current || intent) return;
    if (!navigator.onLine) {
      setMessage("Sin conexión. Reconsulta el estado al volver a conectarte.");
      return;
    }
    const value = Intent.parse({
      operationId: crypto.randomUUID(),
      path,
      method,
      ...(body === undefined ? {} : { body }),
      ...(version ? { version } : {}),
    });
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      setMessage(
        "No se pudo conservar la intención. Habilita almacenamiento de sesión antes de confirmar.",
      );
      return;
    }
    ambiguous.current = false;
    setIntent(value);
    await send(value);
  }
  async function recover() {
    if (!intent || busy.current) return;
    busy.current = true;
    setStatus("pending");
    try {
      const value = await request(
        `/api/operations/${intent.operationId}`,
        OperationDTO,
        "GET",
        undefined,
        lifetime.current.signal,
      );
      if (!lifetime.current.signal.aborted) confirmed(value.receipt);
    } catch (e) {
      if (lifetime.current.signal.aborted) return;
      setStatus("unknown");
      setMessage(
        e instanceof HttpError && e.status === 404
          ? "Comprobante aún no visible. Puede seguir en curso. Puedes consultar otra vez o repetir la misma intención."
          : "No se pudo verificar. La intención sigue pendiente.",
      );
      void refresh();
    } finally {
      busy.current = false;
    }
  }
  return {
    submit,
    recover,
    retry: () => (intent ? send(intent) : undefined),
    status,
    receipt,
    message,
    intent,
    blocked: !!intent || status === "pending",
  };
}

export type EditionCommandController = ReturnType<typeof useCommand>;
