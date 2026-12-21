import { ELO_DEFAULT } from "@derby/contracts";
import {
  type AddRosterInput,
  InitialRating,
  type RosterDTO,
} from "@derby/contracts/tournament";
import type { z } from "zod";

type RatingFields = Pick<
  z.infer<typeof AddRosterInput>,
  "initialRating" | "ratingSource" | "ratingSourceEditionId"
>;
type ExistingRating = Pick<z.infer<typeof RosterDTO>, keyof RatingFields>;
const NEW_RATING = `${ELO_DEFAULT}.000000000000`;

/** The form asks only for Elo. Preserve an unchanged rating's validated source;
 * an explicit numerical override is an organizer assignment, never invented history. */
export function enrollmentRating(
  canRace: boolean,
  raw: string,
  current?: ExistingRating,
): RatingFields | null {
  if (!canRace)
    return {
      initialRating: null,
      ratingSource: null,
      ratingSourceEditionId: null,
    };
  const match = /^(0|[1-9][0-9]*)(?:\.([0-9]{1,12}))?$/.exec(raw);
  if (!match) return null;
  const parsed = InitialRating.safeParse(
    `${match[1]}.${(match[2] ?? "").padEnd(12, "0")}`,
  );
  if (!parsed.success) return null;
  const initialRating = parsed.data;
  if (current?.initialRating === initialRating && current.ratingSource !== null)
    return {
      initialRating,
      ratingSource: current.ratingSource,
      ratingSourceEditionId: current.ratingSourceEditionId,
    };
  return {
    initialRating,
    ratingSource:
      current?.initialRating == null && initialRating === NEW_RATING
        ? "new_default"
        : "custom",
    ratingSourceEditionId: null,
  };
}
