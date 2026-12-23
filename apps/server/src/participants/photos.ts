import { randomUUID } from "node:crypto";
import type pg from "pg";
import { authorizeLocked, transaction } from "../auth/persistence.js";
import { AuthError } from "../auth/security.js";
import type { AuthService } from "../auth/service.js";
import type { PhotoStorage } from "./photo-storage.js";
import { photoDTO } from "./photo-representation.js";
export class ParticipantPhotos {
  constructor(
    readonly auth: AuthService,
    readonly storage: PhotoStorage,
    readonly warn: () => void,
  ) {}
  async authorize(c: pg.PoolClient, token: string, id: number, write: boolean) {
    const { dto } = await authorizeLocked(c, token);
    if (write) {
      if (
        dto.kind !== "account" ||
        (dto.role !== "admin" && dto.participantId !== id)
      )
        throw new AuthError(403, "PERMISSION_DENIED");
    } else if (
      !(
        dto.kind === "account" &&
        (dto.role === "admin" || dto.participantId === id)
      )
    ) {
      const allowed = await c.query(
        dto.kind === "family_viewer"
          ? "SELECT 1 FROM edition_participants WHERE edition_id=$1 AND participant_id=$2"
          : "SELECT 1 FROM edition_participants a JOIN edition_participants b USING(edition_id) WHERE a.participant_id=$1 AND b.participant_id=$2",
        [dto.kind === "family_viewer" ? dto.editionId : dto.participantId, id],
      );
      if (!allowed.rowCount) throw new AuthError(404, "RESOURCE_NOT_FOUND");
    }
  }
  guard(token: string, id: number) {
    return transaction(this.auth.pool, (c) =>
      this.authorize(c, token, id, true),
    );
  }
  async change(token: string, id: number, bytes?: Buffer) {
    let key: string | null = null;
    if (bytes) {
      key = randomUUID();
      // Register before writing, so a crash or ambiguous COMMIT never loses cleanup intent.
      await this.auth.pool.query(
        "INSERT INTO participant_photo_files(key) VALUES($1)",
        [key],
      );
      try {
        await this.storage.put(key, bytes);
      } catch {
        this.warn();
        throw new AuthError(503, "PHOTO_STORAGE_FAILED");
      }
    }
    const events = await transaction(this.auth.pool, async (c) => {
      // Same lock order as competitive commands. Photos change presentation only.
      const editions = (
        await c.query<{ id: number }>(
          "SELECT id FROM editions WHERE id IN (SELECT edition_id FROM edition_participants WHERE participant_id=$1) ORDER BY id FOR UPDATE",
          [id],
        )
      ).rows;
      await this.authorize(c, token, id, true);
      const current = (
        await c.query(
          "SELECT photo_key FROM participants WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      if (!current) throw new AuthError(404, "RESOURCE_NOT_FOUND");
      if (current.photo_key === key) return [];
      // Cooperate with cleanup even if a stalled upload exceeded the grace period.
      if (
        key &&
        !(
          await c.query(
            "SELECT key FROM participant_photo_files WHERE key=$1 FOR UPDATE",
            [key],
          )
        ).rowCount
      )
        throw new AuthError(503, "PHOTO_STORAGE_FAILED");
      await c.query(
        "UPDATE participants SET photo_key=$2,updated_at=now() WHERE id=$1",
        [id, key],
      );
      const events: {
        editionId: number;
        stateVersion: string;
        sceneVersion: string;
      }[] = [];
      for (const e of editions) {
        const v = (
          await c.query(
            "UPDATE editions SET state_version=state_version+1 WHERE id=$1 RETURNING state_version",
            [e.id],
          )
        ).rows[0];
        const scene = (
          await c.query(
            "SELECT scene_version FROM broadcast_state WHERE edition_id=$1",
            [e.id],
          )
        ).rows[0];
        events.push({
          editionId: e.id,
          stateVersion: v.state_version,
          sceneVersion: scene?.scene_version ?? "0",
        });
      }
      return events;
    }).catch((error) => {
      if (!(error instanceof AuthError)) this.warn();
      throw error;
    });
    for (const event of events)
      for (const listener of this.auth.photoListeners) {
        try {
          listener(event);
        } catch {
          this.warn();
        }
      }
    return { photo: photoDTO(id, key) };
  }
  async read(token: string, id: number, key: string) {
    await transaction(this.auth.pool, async (c) => {
      await this.authorize(c, token, id, false);
      if (
        !(
          await c.query(
            "SELECT 1 FROM participants WHERE id=$1 AND photo_key=$2",
            [id, key],
          )
        ).rowCount
      )
        throw new AuthError(404, "RESOURCE_NOT_FOUND");
    });
    try {
      return await this.storage.get(key);
    } catch {
      this.warn();
      throw new AuthError(404, "RESOURCE_NOT_FOUND");
    }
  }
  // One hour grace covers in-flight writes, reads and uncertain COMMIT outcomes.
  // Unique keys are never reused. Bounded batches retry failures on the next pass.
  async cleanup() {
    try {
      await transaction(this.auth.pool, async (c) => {
        const rows = (
          await c.query<{ key: string }>(
            "SELECT key FROM participant_photo_files f WHERE created_at < now()-interval '1 hour' AND NOT EXISTS(SELECT 1 FROM participants p WHERE p.photo_key=f.key) ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED",
          )
        ).rows;
        for (const { key } of rows) {
          if (
            (
              await c.query("SELECT 1 FROM participants WHERE photo_key=$1", [
                key,
              ])
            ).rowCount
          )
            continue;
          try {
            await this.storage.remove(key);
            await c.query("DELETE FROM participant_photo_files WHERE key=$1", [
              key,
            ]);
          } catch {
            this.warn();
          }
        }
      });
    } catch {
      this.warn();
    }
  }
}
