import type { ProfilePatch } from "@derby/contracts/auth";
import type pg from "pg";
import type { z } from "zod";
import { AuthError } from "../auth/security.js";

/** Updates permanent defaults inside the caller's transaction. Edition commands
 * acquire Edition and account/session locks before calling this helper. */
export async function updateParticipantProfile(
  c: pg.PoolClient,
  participantId: number,
  patch: z.infer<typeof ProfilePatch>,
) {
  const current = (
    await c.query<{
      default_display_name: string;
      default_nickname: string | null;
    }>(
      "SELECT default_display_name,default_nickname FROM participants WHERE id=$1 FOR UPDATE",
      [participantId],
    )
  ).rows[0];
  if (!current) throw new AuthError(404, "RESOURCE_NOT_FOUND");
  await c.query(
    "UPDATE participants SET default_display_name=$2,default_nickname=$3,updated_at=now() WHERE id=$1",
    [
      participantId,
      patch.defaultDisplayName ?? current.default_display_name,
      patch.defaultNickname === undefined
        ? current.default_nickname
        : patch.defaultNickname,
    ],
  );
}
