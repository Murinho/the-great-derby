import { ErrorEnvelope, Id } from "@derby/contracts";
import {
  AccountDTO,
  AccountPatch,
  Confirmation,
  CreateParticipantInput,
  DirectoryDTO,
  FamilyLoginInput,
  LoginInput,
  LookupInput,
  ParticipantDTO,
  ProfilePatch,
  ResetCredentialsInput,
  SessionDTO,
} from "@derby/contracts/auth";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { AuthError } from "./security.js";
import type { AuthService } from "./service.js";
export const COOKIE = "__Host-derby_session";
export function cookie(token: string, expiresAt: string) {
  return `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Expires=${new Date(expiresAt).toUTCString()}`;
}
export function requestToken(request: FastifyRequest): string {
  const values = (request.headers.cookie ?? "")
    .split(";")
    .map((v) => v.trim())
    .filter((v) => v.startsWith(`${COOKIE}=`));
  const token = values.length === 1 ? values[0]?.slice(COOKIE.length + 1) : "";
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token))
    throw new AuthError(401, "SESSION_REVOKED");
  return token;
}
function noBody(request: FastifyRequest) {
  if (request.body !== undefined) throw new AuthError(400, "VALIDATION_ERROR");
}
export async function registerAuth(app: FastifyInstance, service: AuthService) {
  const api = app.withTypeProvider<ZodTypeProvider>();
  const errors = {
    400: ErrorEnvelope,
    401: ErrorEnvelope,
    403: ErrorEnvelope,
    404: ErrorEnvelope,
    409: ErrorEnvelope,
    413: ErrorEnvelope,
    429: ErrorEnvelope,
    500: ErrorEnvelope,
    503: ErrorEnvelope,
  };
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
      req.headers.origin !== service.settings.origin
    )
      throw new AuthError(403, "CSRF_REJECTED");
    if (
      req.headers["sec-fetch-site"] &&
      req.headers["sec-fetch-site"] !== "same-origin" &&
      req.headers["sec-fetch-site"] !== "none"
    )
      throw new AuthError(403, "CSRF_REJECTED");
  });
  api.post(
    "/api/auth/login",
    { schema: { body: LoginInput, response: { 200: SessionDTO, ...errors } } },
    async (req, reply) => {
      const result = await service.login(
        req.body.accessCode,
        req.body.pin,
        req.ip,
      );
      reply.header("Set-Cookie", cookie(result.token, result.dto.expiresAt));
      return result.dto;
    },
  );
  api.post(
    "/api/auth/family-login",
    {
      schema: {
        body: FamilyLoginInput,
        response: { 200: SessionDTO, ...errors },
      },
    },
    async (req, reply) => {
      const result = await service.familyLogin(
        req.body.editionId,
        req.body.accessKey,
        req.ip,
      );
      reply.header("Set-Cookie", cookie(result.token, result.dto.expiresAt));
      return result.dto;
    },
  );
  api.get(
    "/api/auth/session",
    { schema: { response: { 200: SessionDTO, ...errors } } },
    (req) => service.session(requestToken(req)),
  );
  api.post(
    "/api/auth/logout",
    {
      preValidation: async (request) => noBody(request),
      schema: {
        response: { 204: z.null(), ...errors },
      },
    },
    async (req, reply) => {
      await service.logout(requestToken(req));
      return reply
        .header("Set-Cookie", cookie("", new Date(0).toISOString()))
        .status(204)
        .send(null);
    },
  );
  api.get(
    "/api/admin/participants",
    { schema: { response: { 200: DirectoryDTO, ...errors } } },
    (req) => service.list(requestToken(req)),
  );
  api.post(
    "/api/admin/participants",
    {
      schema: {
        body: CreateParticipantInput,
        response: { 201: ParticipantDTO, ...errors },
      },
    },
    async (req, reply) =>
      reply
        .status(201)
        .send(
          ParticipantDTO.parse(
            await service.create(requestToken(req), req.body),
          ),
        ),
  );
  api.post(
    "/api/admin/participants/lookup",
    {
      schema: {
        body: LookupInput,
        response: { 200: ParticipantDTO, ...errors },
      },
    },
    async (req) =>
      (await service.list(requestToken(req), req.body.accessCode))[0],
  );
  api.patch(
    "/api/admin/participants/:participantId",
    {
      schema: {
        params: z.strictObject({ participantId: z.coerce.number().pipe(Id) }),
        body: ProfilePatch,
        response: { 200: ParticipantDTO, ...errors },
      },
    },
    (req) =>
      service.profile(requestToken(req), req.params.participantId, req.body),
  );
  const accountParams = z.strictObject({
    accountId: z.coerce.number().pipe(Id),
  });
  api.patch(
    "/api/admin/accounts/:accountId",
    {
      schema: {
        params: accountParams,
        body: AccountPatch,
        response: { 200: AccountDTO, ...errors },
      },
    },
    (req) =>
      service
        .accountCommand(
          requestToken(req),
          req.params.accountId,
          "availability",
          req.body,
        )
        .then((value) => AccountDTO.parse(value)),
  );
  api.post(
    "/api/admin/accounts/:accountId/reset-credentials",
    {
      schema: {
        params: accountParams,
        body: ResetCredentialsInput,
        response: { 200: Confirmation, ...errors },
      },
    },
    (req) =>
      service
        .accountCommand(
          requestToken(req),
          req.params.accountId,
          "reset",
          req.body,
        )
        .then((value) => Confirmation.parse(value)),
  );
  api.post(
    "/api/admin/accounts/:accountId/revoke-sessions",
    {
      preValidation: async (request) => noBody(request),
      schema: {
        params: accountParams,

        response: { 200: Confirmation, ...errors },
      },
    },
    (req) =>
      service
        .accountCommand(requestToken(req), req.params.accountId, "revoke")
        .then((value) => Confirmation.parse(value)),
  );
}
