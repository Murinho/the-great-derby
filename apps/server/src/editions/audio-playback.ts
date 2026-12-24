import {
  BroadcastAudioPlayback,
  type BroadcastAudioInput,
} from "@derby/contracts/tournament";
import type pg from "pg";
import { AuthError } from "../auth/security.js";

export async function readAudioPlayback(c: pg.PoolClient, id: number) {
  const row = (
    await c.query(
      `SELECT version,track_id AS "trackId",playing,volume,transport_version AS "transportVersion",updated_at AS "updatedAt"
     FROM broadcast_audio_playback WHERE edition_id=$1`,
      [id],
    )
  ).rows[0];
  const now = new Date().toISOString();
  return BroadcastAudioPlayback.parse({
    version: "0",
    trackId: null,
    playing: false,
    volume: 35,
    transportVersion: "0",
    ...row,
    updatedAt: row?.updatedAt.toISOString() ?? now,
    serverTime: now,
  });
}

/** Caller holds Edition first and revalidates the admin in the same transaction.
 * CAS makes retries harmless: a delayed command can never undo a later command. */
export async function applyAudioPlayback(
  c: pg.PoolClient,
  id: number,
  input: BroadcastAudioInput,
) {
  const previous = await readAudioPlayback(c, id);
  if (previous.version !== input.expectedVersion)
    throw new AuthError(409, "STALE_COMMAND");
  const next = { ...previous };
  const now = new Date();
  if (input.command === "select") {
    if (
      input.trackId &&
      !(
        await c.query(
          "SELECT 1 FROM broadcast_tracks WHERE edition_id=$1 AND id=$2 AND deleted_at IS NULL",
          [id, input.trackId],
        )
      ).rowCount
    )
      throw new AuthError(404, "RESOURCE_NOT_FOUND");
    next.trackId = input.trackId;
    next.playing = false;
  } else if (input.command === "volume") {
    next.volume = input.volume;
  } else if (input.command === "play") {
    if (!next.trackId) throw new AuthError(409, "AUDIO_TRACK_REQUIRED");
    next.playing = true;
  } else {
    next.playing = false;
  }
  next.version = (BigInt(previous.version) + 1n).toString();
  if (input.command !== "volume") next.transportVersion = next.version;
  next.updatedAt = now.toISOString();
  await c.query(
    `INSERT INTO broadcast_audio_playback(edition_id,track_id,version,playing,volume,transport_version,updated_at)
     VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(edition_id) DO UPDATE SET
     track_id=$2,version=$3,playing=$4,volume=$5,transport_version=$6,updated_at=$7`,
    [
      id,
      next.trackId,
      next.version,
      next.playing,
      next.volume,
      next.transportVersion,
      next.updatedAt,
    ],
  );
  return BroadcastAudioPlayback.parse({
    ...next,
    serverTime: now.toISOString(),
  });
}
