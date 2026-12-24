import { createHash } from "node:crypto";
import {
  BroadcastAudioInput,
  BroadcastAudioPlayback,
  BroadcastTrack,
  BroadcastTracks,
  EditionParams,
  MAX_BROADCAST_AUDIO_BYTES,
  MAX_BROADCAST_TRACKS,
} from "@derby/contracts/tournament";
import { ErrorEnvelope } from "@derby/contracts";
import multipart from "@fastify/multipart";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { authorizeLocked, transaction } from "../auth/persistence.js";
import { requestToken } from "../auth/routes.js";
import { AuthError } from "../auth/security.js";
import type { AuthService } from "../auth/service.js";
import { authorizeRead, edition, readTransaction } from "./persistence.js";
import { audioMime, audioRange } from "./audio.js";
import { applyAudioPlayback, readAudioPlayback } from "./audio-playback.js";

// Only blob transfers need a larger budget than ordinary runtime queries.
// Call inside a transaction: SET LOCAL is undone on both commit and rollback.
async function audioContentQuery(
  c: pg.PoolClient,
  text: string,
  values: unknown[],
) {
  await c.query("SET LOCAL statement_timeout = '15s'");
  // pg supports this per-query option; its QueryConfig declarations omit it.
  const query: pg.QueryConfig & { query_timeout: number } = {
    text,
    values,
    query_timeout: 20_000,
  };
  return c.query(query);
}

export async function registerBroadcastAudio(
  app: FastifyInstance,
  auth: AuthService,
) {
  await app.register(multipart, {
    limits: {
      fileSize: MAX_BROADCAST_AUDIO_BYTES,
      files: 1,
      fields: 0,
      parts: 1,
    },
  });
  app.addHook("onRequest", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    if (
      (!["GET", "HEAD"].includes(req.method) &&
        req.headers.origin !== auth.settings.origin) ||
      (req.headers["sec-fetch-site"] &&
        !["same-origin", "none"].includes(
          String(req.headers["sec-fetch-site"]),
        ))
    )
      throw new AuthError(403, "CSRF_REJECTED");
  });
  const params = EditionParams.extend({ trackId: z.uuid() });
  const errors = {
    400: ErrorEnvelope,
    401: ErrorEnvelope,
    403: ErrorEnvelope,
    404: ErrorEnvelope,
    409: ErrorEnvelope,
    413: ErrorEnvelope,
  };
  const E = "/api/editions/:editionId/audio";
  const columns =
    'id,title,mime_type AS "mimeType",octet_length(content) AS bytes';
  app.get(
    `${E}/playback`,
    {
      schema: {
        params: EditionParams,
        response: { 200: BroadcastAudioPlayback, ...errors },
      },
    },
    async (req) => {
      const { editionId } = EditionParams.parse(req.params);
      return readTransaction(auth.pool, async (c) => {
        await authorizeRead(c, requestToken(req), editionId);
        await edition(c, editionId);
        return readAudioPlayback(c, editionId);
      });
    },
  );
  app.put(
    "/api/admin/editions/:editionId/audio/playback",
    {
      schema: {
        params: EditionParams,
        body: BroadcastAudioInput,
        response: { 200: BroadcastAudioPlayback, ...errors },
      },
      onRequest: async (req) => {
        await auth.requireAdmin(requestToken(req));
      },
    },
    async (req) => {
      const { editionId } = EditionParams.parse(req.params);
      const input = BroadcastAudioInput.parse(req.body);
      return transaction(auth.pool, async (c) => {
        await edition(c, editionId, true);
        await authorizeLocked(c, requestToken(req), [], true);
        return applyAudioPlayback(c, editionId, input);
      });
    },
  );
  app.get(
    E,
    {
      schema: {
        params: EditionParams,
        response: { 200: BroadcastTracks, ...errors },
      },
    },
    async (req) => {
      const { editionId } = EditionParams.parse(req.params);
      return readTransaction(auth.pool, async (c) => {
        await authorizeRead(c, requestToken(req), editionId);
        await edition(c, editionId);
        return BroadcastTracks.parse(
          (
            await c.query(
              `SELECT ${columns} FROM broadcast_tracks WHERE edition_id=$1 AND deleted_at IS NULL ORDER BY created_at,id`,
              [editionId],
            )
          ).rows,
        );
      });
    },
  );
  app.put(
    "/api/admin/editions/:editionId/audio/:trackId",
    {
      bodyLimit: MAX_BROADCAST_AUDIO_BYTES + 65536,
      schema: { params, response: { 200: BroadcastTrack, ...errors } },
      preParsing: async (req) => {
        await auth.requireAdmin(requestToken(req));
      },
    },
    async (req) => {
      const { editionId, trackId } = params.parse(req.params);
      let content: Buffer | undefined;
      let filename = "";
      // Consume the entire multipart message before committing any file.
      for await (const part of req.parts()) {
        if (part.type !== "file" || part.fieldname !== "audio" || content)
          throw new AuthError(400, "AUDIO_INVALID_FILE");
        content = await part.toBuffer();
        filename = part.filename;
        if (part.file.truncated) throw new AuthError(413, "PAYLOAD_TOO_LARGE");
      }
      if (!content) throw new AuthError(400, "AUDIO_INVALID_FILE");
      const mime = audioMime(content);
      const title = filename
        .replace(/^.*[\\/]/, "")
        .replace(/\p{Cc}/gu, "")
        .trim()
        .slice(0, 160);
      if (!title) throw new AuthError(400, "VALIDATION_ERROR");
      const fingerprint = createHash("sha256")
        .update(title)
        .update("\0")
        .update(content)
        .digest();
      return transaction(auth.pool, async (c) => {
        await edition(c, editionId, true);
        const actor = await authorizeLocked(c, requestToken(req), [], true);
        if (!actor.account) throw new AuthError(403, "PERMISSION_DENIED");
        const previous = (
          await c.query(
            `SELECT ${columns},uploaded_by,fingerprint,deleted_at FROM broadcast_tracks WHERE edition_id=$1 AND id=$2`,
            [editionId, trackId],
          )
        ).rows[0];
        if (previous) {
          if (
            previous.uploaded_by !== actor.account.id ||
            !previous.fingerprint.equals(fingerprint)
          )
            throw new AuthError(409, "IDEMPOTENCY_CONFLICT");
          if (previous.deleted_at)
            throw new AuthError(409, "AUDIO_TRACK_DELETED");
          return BroadcastTrack.parse(previous);
        }
        const count = (
          await c.query(
            "SELECT count(*)::int n FROM broadcast_tracks WHERE edition_id=$1 AND deleted_at IS NULL",
            [editionId],
          )
        ).rows[0].n;
        if (count >= MAX_BROADCAST_TRACKS)
          throw new AuthError(409, "AUDIO_LIBRARY_FULL");
        return BroadcastTrack.parse(
          (
            await audioContentQuery(
              c,
              `INSERT INTO broadcast_tracks(edition_id,id,uploaded_by,title,mime_type,content,fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING ${columns}`,
              [
                editionId,
                trackId,
                actor.account.id,
                title,
                mime,
                content,
                fingerprint,
              ],
            )
          ).rows[0],
        );
      });
    },
  );
  app.delete(
    "/api/admin/editions/:editionId/audio/:trackId",
    {
      schema: { params, response: { 204: z.null(), ...errors } },
      onRequest: async (req) => {
        await auth.requireAdmin(requestToken(req));
      },
    },
    async (req, reply) => {
      const { editionId, trackId } = params.parse(req.params);
      await transaction(auth.pool, async (c) => {
        await edition(c, editionId, true);
        await authorizeLocked(c, requestToken(req), [], true);
        // Stop and clear the selection atomically with removal. Stale remote
        // commands cannot restore a deleted track or resume its cached bytes.
        await c.query(
          "UPDATE broadcast_audio_playback SET track_id=NULL,playing=false,transport_version=version+1,version=version+1,updated_at=now() WHERE edition_id=$1 AND track_id=$2",
          [editionId, trackId],
        );
        // Retain the upload identity, discard the audio, and make retries harmless.
        await c.query(
          "UPDATE broadcast_tracks SET deleted_at=now(),content=''::bytea WHERE edition_id=$1 AND id=$2 AND deleted_at IS NULL",
          [editionId, trackId],
        );
      });
      return reply.code(204).send();
    },
  );
  app.get(`${E}/:trackId`, { schema: { params } }, async (req, reply) => {
    const { editionId, trackId } = params.parse(req.params);
    const result = await readTransaction(auth.pool, async (c) => {
      await authorizeRead(c, requestToken(req), editionId);
      const track = (
        await c.query(
          "SELECT mime_type,octet_length(content) AS size FROM broadcast_tracks WHERE edition_id=$1 AND id=$2 AND deleted_at IS NULL",
          [editionId, trackId],
        )
      ).rows[0];
      if (!track) throw new AuthError(404, "RESOURCE_NOT_FOUND");
      const range = audioRange(req.headers.range, track.size);
      if (!range) return { track, range, content: null };
      const content = (
        await audioContentQuery(
          c,
          "SELECT substring(content FROM $3 FOR $4) AS data FROM broadcast_tracks WHERE edition_id=$1 AND id=$2",
          [editionId, trackId, range.start + 1, range.end - range.start + 1],
        )
      ).rows[0].data;
      return { track, range, content };
    });
    reply.header("Accept-Ranges", "bytes");
    if (!result.range)
      return reply
        .code(416)
        .header("Content-Range", `bytes */${result.track.size}`)
        .send();
    const { start, end, partial } = result.range;
    reply
      .type(result.track.mime_type)
      .header("Content-Disposition", "inline")
      .header("Content-Length", end - start + 1);
    if (partial)
      reply
        .code(206)
        .header("Content-Range", `bytes ${start}-${end}/${result.track.size}`);
    return reply.send(result.content ?? undefined);
  });
}
