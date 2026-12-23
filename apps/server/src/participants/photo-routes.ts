import multipart from "@fastify/multipart";
import { ErrorEnvelope, Id } from "@derby/contracts";
import { PhotoResult } from "@derby/contracts/auth";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requestToken } from "../auth/routes.js";
import { AuthError } from "../auth/security.js";
import type { AuthService } from "../auth/service.js";
import { MAX_PHOTO_BYTES, processPhoto } from "./photo-processing.js";
import { FilesystemPhotoStorage } from "./photo-storage.js";
import { ParticipantPhotos } from "./photos.js";
export async function registerPhotos(
  app: FastifyInstance,
  auth: AuthService,
  directory: string,
) {
  const photos = new ParticipantPhotos(
    auth,
    new FilesystemPhotoStorage(directory),
    () => app.log.warn("Participant photo storage operation failed"),
  );
  await app.register(multipart, {
    throwFileSizeLimit: false,
    limits: {
      fileSize: MAX_PHOTO_BYTES,
      files: 1,
      fields: 1,
      parts: 2,
      fieldSize: 256,
      fieldNameSize: 32,
      headerPairs: 20,
    },
  });
  app.addHook("onRequest", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    if (
      req.method !== "GET" &&
      req.method !== "HEAD" &&
      req.headers.origin !== auth.settings.origin
    )
      throw new AuthError(403, "CSRF_REJECTED");
    if (
      req.headers["sec-fetch-site"] &&
      !["same-origin", "none"].includes(String(req.headers["sec-fetch-site"]))
    )
      throw new AuthError(403, "CSRF_REJECTED");
    if (Number(req.headers["content-length"] ?? 0) > MAX_PHOTO_BYTES + 65536)
      throw new AuthError(413, "PAYLOAD_TOO_LARGE");
  });
  const params = z.object({ participantId: z.coerce.number().pipe(Id) });
  for (const method of ["POST", "DELETE"] as const)
    app.route({
      method,
      url: "/api/participants/:participantId/photo",
      schema: {
        params,
        response: {
          200: PhotoResult,
          400: ErrorEnvelope,
          401: ErrorEnvelope,
          403: ErrorEnvelope,
          404: ErrorEnvelope,
          413: ErrorEnvelope,
          429: ErrorEnvelope,
          500: ErrorEnvelope,
          503: ErrorEnvelope,
        },
      },
      bodyLimit: MAX_PHOTO_BYTES + 65536,
      onRequest: async (req) => {
        const p = params.safeParse(req.params);
        if (!p.success) throw new AuthError(400, "VALIDATION_ERROR");
        await photos.guard(requestToken(req), p.data.participantId);
      },
      handler: async (req) => {
        const { participantId } = params.parse(req.params);
        if (method === "DELETE")
          return PhotoResult.parse(
            await photos.change(requestToken(req), participantId),
          );
        let input: Buffer | undefined, crop: unknown;
        const parts = req.parts();
        // @fastify/multipart consumes req.raw, not the stream returned from
        // preParsing. Start its parser first, then observe the same raw stream;
        // a second piped Transform would backpressure it and stall larger files.
        const first = parts.next();
        let received = 0;
        const countBytes = (chunk: Buffer) => {
          received += chunk.length;
          if (received > MAX_PHOTO_BYTES + 65536) {
            req.raw.off("data", countBytes);
            // The multipart parser handles raw errors and rejects its pending
            // iterator/file consumer, allowing a structured 413 response.
            req.raw.emit("error", new AuthError(413, "PAYLOAD_TOO_LARGE"));
            // Discard remaining transport bytes without parsing/buffering them,
            // so the client can receive the error instead of a connection reset.
            req.raw.resume();
          }
        };
        req.raw.on("data", countBytes);
        try {
          for (
            let result = await first;
            !result.done;
            result = await parts.next()
          ) {
            const part = result.value;
            if (part.type === "file") {
              if (part.fieldname !== "photo")
                throw new AuthError(400, "VALIDATION_ERROR");
              input = await part.toBuffer();
              if (part.file.truncated)
                throw new AuthError(413, "PAYLOAD_TOO_LARGE");
            } else {
              if (
                part.fieldname !== "crop" ||
                part.valueTruncated ||
                typeof part.value !== "string"
              )
                throw new AuthError(400, "PHOTO_INVALID_CROP");
              try {
                crop = JSON.parse(part.value);
              } catch {
                throw new AuthError(400, "PHOTO_INVALID_CROP");
              }
            }
          }
        } catch (e) {
          if (e instanceof AuthError) throw e;
          throw new AuthError(400, "VALIDATION_ERROR");
        } finally {
          req.raw.off("data", countBytes);
          await parts.return?.();
        }
        if (!input) throw new AuthError(400, "PHOTO_INVALID_IMAGE");
        return PhotoResult.parse(
          await photos.change(
            requestToken(req),
            participantId,
            await processPhoto(input, crop),
          ),
        );
      },
    });
  app.get(
    "/api/participants/:participantId/photo/:version",
    async (req, reply) => {
      const parsed = params.extend({ version: z.uuid() }).safeParse(req.params);
      if (!parsed.success) throw new AuthError(400, "VALIDATION_ERROR");
      const { participantId, version } = parsed.data;
      return reply
        .type("image/jpeg")
        .header("Content-Disposition", "inline")
        .send(await photos.read(requestToken(req), participantId, version));
    },
  );
  let running = false;
  const cleanup = async () => {
    if (running) return;
    running = true;
    try {
      await photos.cleanup();
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void cleanup(), 60000);
  timer.unref();
  app.addHook("onReady", cleanup);
  app.addHook("onClose", async () => clearInterval(timer));
}
