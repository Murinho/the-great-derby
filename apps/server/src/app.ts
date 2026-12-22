import { registerBroadcastAudio } from "./editions/audio-routes.js";
import { registerPhotos } from "./participants/photo-routes.js";
import { randomUUID } from "node:crypto";
import type { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { ErrorEnvelope, LiveResponse, ReadyResponse } from "@derby/contracts";
import fastifyStatic from "@fastify/static";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import Fastify, { LogController } from "fastify";
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import { HashCapacityError } from "./auth/credentials.js";
import { registerAuth } from "./auth/routes.js";
import { AuthError } from "./auth/security.js";
import type { AuthService } from "./auth/service.js";
import type { Config } from "./config.js";
import { registerEditions } from "./editions/routes.js";

export function buildApp(
  config: Config,
  checkDatabase: () => Promise<void>,
  closeDatabase: () => Promise<void> = async () => {},
  webRoot = fileURLToPath(new URL("../../web/dist/", import.meta.url)),
  auth?: AuthService,
  logStream?: Writable,
) {
  const app = Fastify({
    bodyLimit: 8192,
    trustProxy: false,
    logController: new LogController({ disableRequestLogging: true }),
    logger:
      config.NODE_ENV === "test"
        ? false
        : {
            level: "info",
            ...(logStream ? { stream: logStream } : {}),
            redact: ["req.headers.cookie", "req.headers.authorization"],
          },
    genReqId: () => randomUUID(),
    requestIdHeader: false,
  });
  app.register(swagger, {
    openapi: {
      info: { title: "Gran Derby Navideño", version: "0.7.0" },
      components: {
        securitySchemes: {
          sessionCookie: {
            type: "apiKey",
            in: "cookie",
            name: "__Host-derby_session",
          },
        },
      },
    },
    transform: (input) => {
      const result = jsonSchemaTransform(input);
      if (input.url.endsWith("/events") && result.schema?.response) {
        const responses = result.schema.response as Record<string, unknown>;
        responses["200"] = {
          description:
            "Authorized SSE; state.changed, heartbeat and terminal session.revoked use the shared event schemas. retry 2000 ms; heartbeat 15 s. No durable replay.",
          content: { "text/event-stream": { schema: { type: "string" } } },
        };
      }
      return result;
    },
    transformObject: jsonSchemaTransformObject,
  });
  app.register(async (app) => {
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    if (config.NODE_ENV === "development")
      app.register(swaggerUi, { routePrefix: "/docs" });
    app.addHook("onRequest", async (_request, reply) => {
      if (config.NODE_ENV === "production")
        reply.header("Strict-Transport-Security", "max-age=31536000");
      reply
        .header("X-Content-Type-Options", "nosniff")
        .header("X-Frame-Options", "DENY")
        .header("Referrer-Policy", "no-referrer")
        .header(
          "Content-Security-Policy",
          "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        );
    });
    if (auth) {
      app.register(async (child) => registerAuth(child, auth));
      app.register(async (child) =>
        registerPhotos(
          child,
          auth,
          config.PHOTO_STORAGE_DIR ??
            process.env.PHOTO_STORAGE_DIR ??
            `${process.cwd()}/private/photos`,
        ),
      );
      app.register(async (child) => registerEditions(child, auth));
      app.register(async (child) => registerBroadcastAudio(child, auth));
    }
    app.setErrorHandler((error, request, reply) => {
      if (error instanceof AuthError) {
        if (error.retryAfter) reply.header("Retry-After", error.retryAfter);
        if (
          error.status === 401 &&
          !["/api/auth/login", "/api/auth/family-login"].includes(
            request.routeOptions.url ?? "",
          )
        )
          reply.header(
            "Set-Cookie",
            "__Host-derby_session=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0",
          );
        return reply.status(error.status).send({
          code: error.code,
          message: error.code.startsWith("PHOTO_")
            ? ({
                PHOTO_INVALID_IMAGE:
                  "La imagen no es válida. Usa JPG, PNG o WebP estático de hasta 24 megapíxeles.",
                PHOTO_INVALID_CROP: "El recorte no es válido.",
                PHOTO_STORAGE_FAILED:
                  "No se pudo guardar la foto. Intenta de nuevo.",
              }[error.code] ?? "No se pudo procesar la foto.")
            : error.code === "ELO_MODEL_INCOMPATIBLE"
              ? "Esta edición usa reglas Elo anteriores. Requiere una conversión explícita o una nueva edición; no puede continuar con el modelo actual."
              : error.code === "ELO_RATING_OUT_OF_RANGE"
                ? "Los ratings de la edición deben estar entre 1200 y 1800. No se ha aplicado la operación."
                : "No se pudo completar la solicitud",
          requestId: request.id,
        });
      }
      if (error instanceof HashCapacityError)
        return reply.header("Retry-After", 1).status(429).send({
          code: "RATE_LIMITED",
          message: "Intenta de nuevo más tarde",
          requestId: request.id,
        });
      if (
        typeof error === "object" &&
        error !== null &&
        "statusCode" in error &&
        (error.statusCode === 400 ||
          error.statusCode === 413 ||
          error.statusCode === 415)
      )
        return reply.status(error.statusCode).send({
          code:
            error.statusCode === 413 ? "PAYLOAD_TOO_LARGE" : "VALIDATION_ERROR",
          message: "Solicitud no válida",
          requestId: request.id,
        });
      const validation =
        typeof error === "object" && error !== null && "validation" in error;
      reply.status(validation ? 400 : 500).send({
        code: validation ? "VALIDATION_ERROR" : "INTERNAL_ERROR",
        message: validation ? "Solicitud no válida" : "Error interno",
        requestId: request.id,
      });
    });
    app.get(
      "/health/live",
      { schema: { response: { 200: LiveResponse } } },
      async () => ({ status: "ok" as const }),
    );
    app.get(
      "/health/ready",
      { schema: { response: { 200: ReadyResponse, 503: ErrorEnvelope } } },
      async (request, reply) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            checkDatabase(),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error("timeout")), 1500);
            }),
          ]);
          return { status: "ready" as const };
        } catch {
          return reply.status(503).send({
            code: "SERVICE_UNAVAILABLE",
            message: "Service temporarily unavailable",
            requestId: request.id,
          });
        } finally {
          clearTimeout(timer);
        }
      },
    );
    app.register(fastifyStatic, {
      root: webRoot,
      wildcard: false,
      index: false,
    });
    app.setNotFoundHandler((request, reply) => {
      const path = request.url.split("?")[0];
      if (
        (request.method === "GET" || request.method === "HEAD") &&
        ["/", "/admin", "/admin/", "/tv", "/tv/"].includes(path ?? "")
      )
        return reply.sendFile("index.html");
      return reply.status(404).send({
        code: "NOT_FOUND",
        message: "Not found",
        requestId: request.id,
      });
    });
    app.addHook("onClose", closeDatabase);
  });
  return app;
}
