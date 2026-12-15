import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { ErrorEnvelope, LiveResponse, ReadyResponse } from "@derby/contracts";
import fastifyStatic from "@fastify/static";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import Fastify from "fastify";
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import type { Config } from "./config.js";

export function buildApp(
  config: Config,
  checkDatabase: () => Promise<void>,
  closeDatabase: () => Promise<void> = async () => {},
  webRoot = fileURLToPath(new URL("../../web/dist/", import.meta.url)),
) {
  const app = Fastify({
    logger:
      config.NODE_ENV === "test"
        ? false
        : {
            level: "info",
            redact: ["req.headers.cookie", "req.headers.authorization"],
          },
    genReqId: () => randomUUID(),
    requestIdHeader: false,
  });
  app.register(swagger, {
    openapi: { info: { title: "Gran Derby Navideño", version: "0.1.0" } },
    transform: jsonSchemaTransform,
  });
  app.register(async (app) => {
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    if (config.NODE_ENV === "development")
      app.register(swaggerUi, { routePrefix: "/docs" });
    app.setErrorHandler((error, request, reply) => {
      const validation =
        typeof error === "object" && error !== null && "validation" in error;
      reply.status(validation ? 400 : 500).send({
        code: validation ? "VALIDATION_ERROR" : "INTERNAL_ERROR",
        message: validation ? "Invalid request" : "Internal server error",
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
