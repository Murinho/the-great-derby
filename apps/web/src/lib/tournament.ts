import { OperationId, StateVersion } from "@derby/contracts";
import {
  AdminSnapshot,
  BroadcastSnapshot,
  CommandReceipt,
  EditionSnapshot,
  EditionsDTO,
  OperationDTO,
} from "@derby/contracts/tournament";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { z } from "zod";
import { HttpError, request } from "./http.js";
import {
  EditionSynchronization,
  monotonic,
  type SyncStatus,
  versionsOf,
} from "./synchronization.js";
export const INTENT_PREFIX = "derby.intent:";
const Intent = z.strictObject({
  operationId: OperationId,
  path: z
    .string()
    .regex(
      /^\/api\/(admin\/editions(?:\/\d+(?:\/participants(?:\/\d+)?|\/bracket\/(?:generate|confirm|order)|\/(?:start|pause|resume|close|broadcast)|\/matches\/\d+\/(?:present|open-betting|close-betting|delegated-bets|start-attempt|cancel-countdown|repeat|provisional-result|settle|void|reschedule|rollback))?)?|editions\/\d+\/(?:me\/profile|matches\/\d+\/bets))$/,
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
    structuralSharing: monotonic,
    retry: false,
    staleTime: 15000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
}
export function useSynchronization(
  identity: string,
  id: number,
  enabled = true,
) {
  const client = useQueryClient();
  const [status, setStatus] = useState<SyncStatus>({
    connected: false,
    fresh: false,
    stale: false,
    observedSceneVersion: "0",
  });
  useEffect(() => {
    setStatus({
      connected: false,
      fresh: false,
      stale: false,
      observedSceneVersion: "0",
    });
    if (id <= 0 || !enabled) return;
    // Edition changes discard identity-scoped cached reads and pending ownership.
    try {
      for (const key of Object.keys(sessionStorage))
        if (
          key.startsWith(INTENT_PREFIX) &&
          key !== `${INTENT_PREFIX}${identity.split(":")[1]}:${id}`
        )
          sessionStorage.removeItem(key);
    } catch {
      /* Reads still recover when browser storage is unavailable. */
    }
    void client.cancelQueries({
      predicate: (q) =>
        q.queryKey[0] === "edition" &&
        (q.queryKey[1] !== identity || q.queryKey[2] !== id),
    });
    client.removeQueries({
      predicate: (q) =>
        q.queryKey[0] === "edition" &&
        (q.queryKey[1] !== identity || q.queryKey[2] !== id),
    });
    const queries = () =>
      client
        .getQueryCache()
        .findAll({ queryKey: ["edition", identity, id] })
        .filter((q) => q.getObserversCount() > 0 && q.isActive());
    const sync = new EditionSynchronization({
      editionId: id,
      source: () => new EventSource(`/api/editions/${id}/events`),
      reads: () =>
        queries().map((q) => ({
          versions: versionsOf(q.state.data),
          fetching: q.state.fetchStatus === "fetching",
          failed: q.state.status === "error",
        })),
      active: () =>
        queries().some((q) => {
          const d = q.state.data as
            | {
                state?: EditionSnapshot;
                currentCompetitionState?: EditionSnapshot;
              }
            | undefined;
          return (
            (d?.state ?? d?.currentCompetitionState)?.edition.status ===
            "in_progress"
          );
        }),
      refresh: async () => {
        await client.invalidateQueries(
          { queryKey: ["edition", identity, id] },
          { cancelRefetch: false },
        );
        if (identity.startsWith("account:"))
          void client.invalidateQueries(
            { queryKey: ["participants", identity] },
            { cancelRefetch: false },
          );
      },
      status: (next) => {
        client.setQueryData(["synchronization", identity, id], next);
        setStatus((old) =>
          old.connected === next.connected &&
          old.fresh === next.fresh &&
          old.stale === next.stale &&
          old.observedSceneVersion === next.observedSceneVersion
            ? old
            : next,
        );
      },
      revoke: () => window.dispatchEvent(new Event("auth-lost")),
    });
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      const key = event.query.queryKey;
      if (key[0] === "edition" && key[1] === identity && key[2] === id) {
        const error = event.query.state.error;
        if (
          ["admin", "snapshot", "broadcast"].includes(String(key[3])) &&
          error instanceof HttpError &&
          [401, 403, 404].includes(error.status)
        ) {
          sync.stop();
          window.dispatchEvent(new Event("auth-lost"));
        } else sync.changed();
      }
    });
    const foreground = () => {
      if (document.visibilityState === "visible") sync.request();
    };
    window.addEventListener("focus", sync.request);
    window.addEventListener("online", sync.request);
    window.addEventListener("offline", sync.request);
    document.addEventListener("visibilitychange", foreground);
    const stop = () => sync.stop();
    window.addEventListener("auth-lost", stop);
    sync.changed();
    return () => {
      stop();
      unsubscribe();
      window.removeEventListener("focus", sync.request);
      window.removeEventListener("online", sync.request);
      window.removeEventListener("offline", sync.request);
      window.removeEventListener("auth-lost", stop);
      document.removeEventListener("visibilitychange", foreground);
    };
  }, [client, identity, id, enabled]);
  return status;
}
export function useEdition(
  identity: string,
  id: number,
  admin: boolean,
  subscribe = true,
) {
  const query = useEditionSnapshot(identity, id, admin);
  const sync = useSynchronization(identity, id, subscribe);
  return { ...query, ...sync, fresh: sync.fresh && navigator.onLine };
}
export function useBroadcast(identity: string, id: number, subscribe = false) {
  const query = useQuery({
    queryKey: ["edition", identity, id, "broadcast"],
    enabled: id > 0,
    queryFn: ({ signal }) =>
      request(
        `/api/editions/${id}/broadcast`,
        BroadcastSnapshot,
        "GET",
        undefined,
        signal,
      ),
    structuralSharing: monotonic,
    retry: false,
    staleTime: 15000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const sync = useSynchronization(identity, id, subscribe);
  return { ...query, ...sync, fresh: sync.fresh && navigator.onLine };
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
    onDispatch?: () => void,
  ) {
    if (busy.current || intent) return;
    const synchronization = client.getQueryData<SyncStatus>([
      "synchronization",
      `account:${actor}`,
      editionId,
    ]);
    if (editionId > 0 && synchronization && !synchronization.fresh) {
      setMessage(
        "Reconectando… Consulta el estado antes de confirmar una nueva operación.",
      );
      return;
    }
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
    // Keep gesture-bound feedback synchronous, after all local submission guards.
    // Recovery and retries deliberately do not invoke it again.
    onDispatch?.();
    await send(value);
  }
  async function recover() {
    if (!intent || busy.current) return;
    busy.current = true;
    setStatus("pending");
    setMessage("Verificando confirmación…");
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
