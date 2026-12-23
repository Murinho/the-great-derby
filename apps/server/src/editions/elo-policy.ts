import { ELO_K, ELO_RULES_VERSION, ELO_SCALE } from "@derby/contracts";
import { InitialRating } from "@derby/contracts/tournament";
import type pg from "pg";
import { AuthError } from "../auth/security.js";
import { type EditionRow, roster } from "./persistence.js";
export function requireEloModel(e: EditionRow) {
  if (
    e.rules_version !== ELO_RULES_VERSION ||
    e.elo_scale !== ELO_SCALE ||
    e.elo_k !== ELO_K
  )
    throw new AuthError(409, "ELO_MODEL_INCOMPATIBLE");
}
export async function validateCurrentRatings(c: pg.PoolClient, e: EditionRow) {
  requireEloModel(e);
  for (const p of await roster(c, e.id, true)) {
    if (
      p.can_race &&
      (!InitialRating.safeParse(p.initial_rating).success ||
        !InitialRating.safeParse(p.current_rating).success)
    )
      throw new AuthError(409, "ELO_RATING_OUT_OF_RANGE");
  }
}
