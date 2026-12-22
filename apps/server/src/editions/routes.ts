import { ErrorEnvelope } from "@derby/contracts";
import {
  AddRosterInput,
  AdminParticipantDetail,
  AdminSnapshot,
  AttemptInput,
  BetInput,
  BroadcastInput,
  BroadcastSnapshot,
  CloseBettingInput,
  CommandHeaders,
  CommandReceipt,
  CreateEditionInput,
  DelegatedBetInput,
  DeleteHeaders,
  EditionParams,
  EditionPatch,
  EditionProfilePatch,
  EditionSnapshot,
  EditionsDTO,
  LogicalExport,
  MatchParams,
  OperationDTO,
  OperationParams,
  OrderInput,
  ParticipantSnapshot,
  PauseInput,
  ProvisionalInput,
  Reconciliation,
  RepeatInput,
  RollbackInput,
  RosterParams,
  RosterPatch,
  SettleInput,
  StartAttemptInput,
  VersionInput,
  VoidInput,
} from "@derby/contracts/tournament";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { requestToken } from "../auth/routes.js";
import { AuthError } from "../auth/security.js";
import type { AuthService } from "../auth/service.js";
import { EditionService } from "./service.js";
import { writeSse } from "./sse.js";
export async function registerEditions(
  app: FastifyInstance,
  auth: AuthService,
) {
  const service = new EditionService(auth.pool),
    api = app.withTypeProvider<ZodTypeProvider>();
  const photoListener = (event: Parameters<EditionService["publish"]>[0]) =>
    service.publish(event);
  auth.photoListeners.add(photoListener);
  app.addHook("onClose", async () => {
    auth.photoListeners.delete(photoListener);
  });
  const errors = {
    400: ErrorEnvelope,
    401: ErrorEnvelope,
    403: ErrorEnvelope,
    404: ErrorEnvelope,
    409: ErrorEnvelope,
    413: ErrorEnvelope,
    500: ErrorEnvelope,
    503: ErrorEnvelope,
  };
  api.addHook("onRoute", (route) => {
    if (route.schema) route.schema.security = [{ sessionCookie: [] }];
  });
  api.addHook("onRequest", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    if (
      (Number(req.headers["content-length"] ?? 0) > 0 ||
        req.headers["transfer-encoding"]) &&
      !/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? "")
    )
      throw new AuthError(400, "VALIDATION_ERROR");
    if (
      !["GET", "HEAD"].includes(req.method) &&
      req.headers.origin !== auth.settings.origin
    )
      throw new AuthError(403, "CSRF_REJECTED");
    if (
      req.headers["sec-fetch-site"] &&
      !["same-origin", "none"].includes(req.headers["sec-fetch-site"])
    )
      throw new AuthError(403, "CSRF_REJECTED");
  });
  api.get(
    "/api/editions",
    { schema: { response: { 200: EditionsDTO, ...errors } } },
    (req) => service.list(requestToken(req)),
  );
  api.post(
    "/api/admin/editions",
    {
      schema: {
        body: CreateEditionInput,
        headers: CommandHeaders,
        response: { 201: CommandReceipt, ...errors },
      },
    },
    async (req, reply) => {
      const r = await service.create(
        requestToken(req),
        req.headers["idempotency-key"],
        req.body,
      );
      return reply.code(r.status).send(r.receipt);
    },
  );
  const A = "/api/admin/editions/:editionId",
    E = "/api/editions/:editionId";
  api.get(
    `${E}/broadcast`,
    {
      schema: {
        params: EditionParams,
        response: { 200: BroadcastSnapshot, ...errors },
      },
    },
    (req) => service.broadcast(requestToken(req), req.params.editionId),
  );
  api.post(
    `${A}/broadcast`,
    {
      schema: {
        params: EditionParams,
        body: BroadcastInput,
        headers: CommandHeaders,
        response: { 200: CommandReceipt, ...errors },
      },
    },
    async (req) =>
      (
        await service.command(
          requestToken(req),
          req.params.editionId,
          req.headers["idempotency-key"],
          { type: "broadcast.changed", body: req.body },
        )
      ).receipt,
  );
  api.patch(
    A,
    {
      schema: {
        params: EditionParams,
        body: EditionPatch,
        headers: CommandHeaders,
        response: { 200: CommandReceipt, ...errors },
      },
    },
    async (req) =>
      (
        await service.command(
          requestToken(req),
          req.params.editionId,
          req.headers["idempotency-key"],
          { type: "edition.updated", body: req.body },
        )
      ).receipt,
  );
  api.post(
    `${A}/participants`,
    {
      schema: {
        params: EditionParams,
        body: AddRosterInput,
        headers: CommandHeaders,
        response: { 201: CommandReceipt, ...errors },
      },
    },
    async (req, reply) => {
      const r = await service.command(
        requestToken(req),
        req.params.editionId,
        req.headers["idempotency-key"],
        { type: "roster.added", body: req.body },
      );
      return reply.code(r.status).send(r.receipt);
    },
  );
  api.patch(
    `${A}/participants/:participantId`,
    {
      schema: {
        params: RosterParams,
        body: RosterPatch,
        headers: CommandHeaders,
        response: { 200: CommandReceipt, ...errors },
      },
    },
    async (req) =>
      (
        await service.command(
          requestToken(req),
          req.params.editionId,
          req.headers["idempotency-key"],
          {
            type: "roster.updated",
            participantId: req.params.participantId,
            body: req.body,
          },
        )
      ).receipt,
  );
  api.delete(
    `${A}/participants/:participantId`,
    {
      preValidation: async (req) => {
        if (req.body !== undefined)
          throw new AuthError(400, "VALIDATION_ERROR");
      },
      schema: {
        params: RosterParams,
        headers: DeleteHeaders,
        response: { 200: CommandReceipt, ...errors },
      },
    },
    async (req) =>
      (
        await service.command(
          requestToken(req),
          req.params.editionId,
          req.headers["idempotency-key"],
          {
            type: "roster.removed",
            participantId: req.params.participantId,
            body: {
              expectedStateVersion: req.headers["if-match"].slice(1, -1),
            },
          },
        )
      ).receipt,
  );
  for (const [path, type] of [
    ["bracket/generate", "bracket.generated"],
    ["bracket/confirm", "bracket.confirmed"],
    ["start", "edition.started"],
  ] as const)
    api.post(
      `${A}/${path}`,
      {
        schema: {
          params: EditionParams,
          body: VersionInput,
          headers: CommandHeaders,
          response: { 200: CommandReceipt, ...errors },
        },
      },
      async (req) =>
        (
          await service.command(
            requestToken(req),
            req.params.editionId,
            req.headers["idempotency-key"],
            { type, body: req.body },
          )
        ).receipt,
    );
  api.patch(
    `${A}/bracket/order`,
    {
      schema: {
        params: EditionParams,
        body: OrderInput,
        headers: CommandHeaders,
        response: { 200: CommandReceipt, ...errors },
      },
    },
    async (req) =>
      (
        await service.command(
          requestToken(req),
          req.params.editionId,
          req.headers["idempotency-key"],
          { type: "bracket.ordered", body: req.body },
        )
      ).receipt,
  );
  api.get(
    `${E}/snapshot`,
    {
      schema: {
        params: EditionParams,
        response: { 200: EditionSnapshot, ...errors },
      },
    },
    async (req) =>
      EditionSnapshot.parse(
        await service.snapshot(requestToken(req), req.params.editionId),
      ),
  );
  api.get(
    `${A}/snapshot`,
    {
      schema: {
        params: EditionParams,
        response: { 200: AdminSnapshot, ...errors },
      },
    },
    async (req) =>
      AdminSnapshot.parse(
        await service.snapshot(requestToken(req), req.params.editionId, true),
      ),
  );
  api.patch(
    `${E}/me/profile`,
    {
      schema: {
        params: EditionParams,
        body: EditionProfilePatch,
        headers: CommandHeaders,
        response: { 200: CommandReceipt, ...errors },
      },
    },
    async (req) =>
      (
        await service.command(
          requestToken(req),
          req.params.editionId,
          req.headers["idempotency-key"],
          { type: "profile.updated", body: req.body },
        )
      ).receipt,
  );
  api.get(
    "/api/operations/:operationId",
    {
      schema: {
        params: OperationParams,
        response: { 200: OperationDTO, ...errors },
      },
    },
    (req) => service.operation(requestToken(req), req.params.operationId),
  );
  for (const [path, type] of [
    ["present", "match.presented"],
    ["open-betting", "match.betting_opened"],
  ] as const)
    api.post(
      `${A}/matches/:matchId/${path}`,
      {
        schema: {
          params: MatchParams,
          body: VersionInput,
          headers: CommandHeaders,
          response: { 200: CommandReceipt, ...errors },
        },
      },
      async (req) =>
        (
          await service.command(
            requestToken(req),
            req.params.editionId,
            req.headers["idempotency-key"],
            { type, matchId: req.params.matchId, body: req.body },
          )
        ).receipt,
    );
  api.post(
    `${A}/matches/:matchId/close-betting`,
    {
      schema: {
        params: MatchParams,
        body: CloseBettingInput,
        headers: CommandHeaders,
        response: { 200: CommandReceipt, ...errors },
      },
    },
    async (req) =>
      (
        await service.command(
          requestToken(req),
          req.params.editionId,
          req.headers["idempotency-key"],
          {
            type: "match.betting_closed",
            matchId: req.params.matchId,
            body: req.body,
          },
        )
      ).receipt,
  );
  api.post(
    `${E}/matches/:matchId/bets`,
    {
      schema: {
        params: MatchParams,
        body: BetInput,
        headers: CommandHeaders,
        response: { 201: CommandReceipt, ...errors },
      },
    },
    async (req, reply) =>
      reply.code(201).send(
        (
          await service.command(
            requestToken(req),
            req.params.editionId,
            req.headers["idempotency-key"],
            {
              type: "bet.confirmed",
              matchId: req.params.matchId,
              body: req.body,
            },
          )
        ).receipt,
      ),
  );
  api.post(
    `${A}/matches/:matchId/delegated-bets`,
    {
      schema: {
        params: MatchParams,
        body: DelegatedBetInput,
        headers: CommandHeaders,
        response: { 201: CommandReceipt, ...errors },
      },
    },
    async (req, reply) =>
      reply.code(201).send(
        (
          await service.command(
            requestToken(req),
            req.params.editionId,
            req.headers["idempotency-key"],
            {
              type: "bet.delegated",
              matchId: req.params.matchId,
              body: req.body,
            },
          )
        ).receipt,
      ),
  );
  api.get(
    `${E}/me`,
    {
      schema: {
        params: EditionParams,
        querystring: z.strictObject({}),
        response: { 200: ParticipantSnapshot, ...errors },
      },
    },
    async (req) =>
      ParticipantSnapshot.parse(
        await service.participant(requestToken(req), req.params.editionId),
      ),
  );
  api.get(
    `${A}/participants/:participantId`,
    {
      schema: {
        params: RosterParams,
        response: { 200: AdminParticipantDetail, ...errors },
      },
    },
    async (req) =>
      AdminParticipantDetail.parse(
        await service.participant(
          requestToken(req),
          req.params.editionId,
          req.params.participantId,
        ),
      ),
  );

  for (const [path, type, body] of [
    ["start-attempt", "race.started", StartAttemptInput],
    ["cancel-countdown", "race.cancelled", AttemptInput],
    ["repeat", "race.repeated", RepeatInput],
    ["provisional-result", "result.provisional", ProvisionalInput],
    ["settle", "settlement.confirmed", SettleInput],
  ] as const)
    api.post(
      `${A}/matches/:matchId/${path}`,
      {
        schema: {
          params: MatchParams,
          body,
          headers: CommandHeaders,
          response: { 200: CommandReceipt, 201: CommandReceipt, ...errors },
        },
      },
      async (req, reply) => {
        // Each schema is paired with its command discriminator above.
        const command = {
          type,
          matchId: req.params.matchId,
          body: req.body,
        } as import("./race.js").RaceCommand;
        const r = await service.command(
          requestToken(req),
          req.params.editionId,
          req.headers["idempotency-key"],
          command,
        );
        return reply.code(r.status).send(r.receipt);
      },
    );
  for (const [path, type, body] of [
    ["pause", "edition.paused", PauseInput],
    ["resume", "edition.resumed", VersionInput],
    ["close", "edition.closed", VersionInput],
  ] as const) {
    api.post(
      `${A}/${path}`,
      {
        schema: {
          params: EditionParams,
          body,
          headers: CommandHeaders,
          response: { 200: CommandReceipt, ...errors },
        },
      },
      async (req) =>
        (
          await service.command(
            requestToken(req),
            req.params.editionId,
            req.headers["idempotency-key"],
            { type, body: req.body } as import("./recovery.js").RecoveryCommand,
          )
        ).receipt,
    );
  }
  for (const [path, type, body] of [
    ["void", "match.voided", VoidInput],
    ["reschedule", "match.rescheduled", VersionInput],
    ["rollback", "settlement.reversed", RollbackInput],
  ] as const) {
    api.post(
      `${A}/matches/:matchId/${path}`,
      {
        schema: {
          params: MatchParams,
          body,
          headers: CommandHeaders,
          response: { 200: CommandReceipt, ...errors },
        },
      },
      async (req) =>
        (
          await service.command(
            requestToken(req),
            req.params.editionId,
            req.headers["idempotency-key"],
            {
              type,
              matchId: req.params.matchId,
              body: req.body,
            } as import("./recovery.js").RecoveryCommand,
          )
        ).receipt,
    );
  }
  api.get(
    `${A}/reconciliation`,
    {
      schema: {
        params: EditionParams,
        response: { 200: Reconciliation, ...errors },
      },
    },
    (req) => service.reconciliation(requestToken(req), req.params.editionId),
  );
  api.get(
    `${A}/export`,
    {
      schema: {
        params: EditionParams,
        response: { 200: LogicalExport, ...errors },
      },
    },
    async (req, reply) => {
      const archive = await service.export(
        requestToken(req),
        req.params.editionId,
      );
      reply.header(
        "Content-Disposition",
        `attachment; filename="derby-${req.params.editionId}.json"`,
      );
      return archive;
    },
  );
  const closeStreams = new Set<() => void>();
  // close before Fastify waits for long-lived sockets.
  app.addHook("preClose", async () => {
    for (const close of closeStreams) close();
  });
  api.get(
    `${E}/events`,
    {
      schema: {
        params: EditionParams,
        response: {
          200: z.string().meta({
            description:
              "text/event-stream: state.changed, heartbeat, session.revoked; contracts in packages/contracts/tournament",
          }),
          ...errors,
        },
      },
    },
    async (req, reply) => {
      const token = requestToken(req),
        id = req.params.editionId;
      const state = await service.streamState(token, id);
      if (closeStreams.size >= 50)
        throw new AuthError(503, "SERVICE_UNAVAILABLE");
      reply.hijack();
      for (const [name, value] of Object.entries(reply.getHeaders()))
        if (value !== undefined) reply.raw.setHeader(name, value);
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
        "X-Content-Type-Options": "nosniff",
      });
      let closed = false,
        busy = false,
        timer: ReturnType<typeof setInterval>;
      function close() {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        service.listeners.delete(changed);
        closeStreams.delete(close);
        req.raw.removeListener("close", close);
        reply.raw.end();
      }
      function send(event: string, value: unknown) {
        if (closed) return;
        writeSse(reply.raw, event, value, close);
      }
      async function heartbeat() {
        if (closed || busy) return;
        busy = true;
        try {
          const current = await service.streamState(token, id);
          send("heartbeat", current);
        } catch (e) {
          if (e instanceof AuthError) {
            send("session.revoked", {
              reason:
                e.code === "SESSION_EXPIRED"
                  ? "expired"
                  : e.status === 401
                    ? "revoked"
                    : "scope_lost",
            });
          }
          close();
        } finally {
          busy = false;
        }
      }
      function changed(event: {
        editionId: number;
        stateVersion: string;
        sceneVersion: string;
      }) {
        if (event.editionId === id) send("state.changed", event);
      }
      timer = setInterval(() => void heartbeat(), 15000);
      timer.unref();
      closeStreams.add(close);
      service.listeners.add(changed);
      req.raw.on("close", close);
      reply.raw.write("retry: 2000\n\n");
      send("heartbeat", state);
      // Reconcile any commit between authorization and listener attachment.
      void heartbeat();
    },
  );
}
