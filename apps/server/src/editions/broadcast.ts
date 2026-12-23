import {
  type BroadcastInput,
  type BroadcastRefs,
  BroadcastScene,
  BroadcastSnapshot,
  type EditionSnapshot,
  type SceneEligibility,
} from "@derby/contracts/tournament";
import type pg from "pg";
import { AuthError } from "../auth/security.js";

type Match = NonNullable<EditionSnapshot["currentMatch"]>;
export interface BroadcastRow {
  scene: BroadcastScene;
  scene_version: string;
  presentation_mode: "automatic" | "manual";
  match_id: number | null;
  attempt_id: number | null;
  settlement_revision_id: number | null;
  featured_participant_id: number | null;
  scene_started_at: Date;
}
export const emptyRefs: BroadcastRefs = {
  matchId: null,
  attemptId: null,
  revisionId: null,
  participantId: null,
};
function allMatches(state: EditionSnapshot) {
  return state.tournament.rounds.flatMap((r) => r.matches);
}
export function latestResult(state: EditionSnapshot) {
  return allMatches(state)
    .filter((m) => m.result?.revisionId)
    .sort(
      (a, b) => (b.result?.revisionId ?? 0) - (a.result?.revisionId ?? 0),
    )[0];
}
function refs(match?: Match | null, result = false): BroadcastRefs {
  return {
    ...emptyRefs,
    matchId: match?.id ?? null,
    attemptId: result
      ? (match?.result?.attemptId ?? null)
      : (match?.attempt?.id ?? null),
    revisionId: result ? (match?.result?.revisionId ?? null) : null,
  };
}
/** This catalog is used for both console hints and locked command validation. */
export function sceneEligibility(state: EditionSnapshot): SceneEligibility[] {
  const match = state.currentMatch ?? state.nextMatch;
  const latest = latestResult(state);
  const final = state.tournament.rounds.at(-1)?.matches[0];
  const active =
    state.edition.status === "in_progress" && !state.edition.pausedAt;
  const celebrating = !!latest && !state.currentMatch;
  return BroadcastScene.options.map((scene) => {
    let allowed = false,
      reason = "No disponible en el estado actual";
    let references = { ...emptyRefs };
    switch (scene) {
      case "participant_intro":
      case "draw":
      case "upset":
        reason = "Presentación cinematográfica aún no disponible";
        break;
      case "welcome":
      case "intermission":
      case "correction":
        allowed = true;
        break;
      case "bracket":
        allowed = state.tournament.rounds.length > 0;
        break;
      case "leaderboard":
        allowed = state.ranking.length > 0;
        if (celebrating) references = refs(latest, true);
        break;
      case "versus":
        allowed =
          active &&
          !!match &&
          ["scheduled", "presented"].includes(match.status) &&
          match.a.kind === "participant" &&
          match.b.kind === "participant";
        references = { ...emptyRefs, matchId: match?.id ?? null };
        break;
      case "betting_open":
      case "betting_closed":
      case "repeat":
        allowed = active && match?.status === scene;
        references = { ...emptyRefs, matchId: match?.id ?? null };
        break;
      case "countdown":
      case "racing":
        allowed =
          active &&
          match?.status === "attempt_active" &&
          match.attempt?.status === "active" &&
          (scene === "countdown"
            ? match.attempt.phase === "countdown"
            : ["racing", "expired"].includes(match.attempt.phase));
        references = refs(match);
        break;
      case "victory":
        allowed = celebrating && !state.edition.pausedAt;
        references = refs(latest, true);
        break;
      case "grand_final":
        allowed =
          active &&
          !!final &&
          final.a.kind === "participant" &&
          final.b.kind === "participant" &&
          ["scheduled", "presented"].includes(final.status) &&
          (!state.currentMatch || state.currentMatch.id === final.id);
        references = { ...emptyRefs, matchId: final?.id ?? null };
        break;
      case "race_champion":
      case "coin_champion":
      case "awards":
        allowed =
          !!state.championships.raceChampionId && !state.edition.pausedAt;
        break;
      case "closing":
        allowed = state.edition.status === "completed";
        break;
    }
    if (
      !allowed &&
      state.edition.pausedAt &&
      !["participant_intro", "draw", "upset"].includes(scene)
    )
      reason = "Edición pausada: usa Intermedio o Corrección";
    return {
      scene,
      allowed,
      reason: allowed ? null : reason,
      refs: references,
    };
  });
}
export function automaticScene(state: EditionSnapshot): {
  scene: BroadcastScene;
  refs: BroadcastRefs;
} {
  if (state.edition.pausedAt)
    return { scene: "intermission", refs: { ...emptyRefs } };
  if (state.edition.status === "completed")
    return { scene: "closing", refs: { ...emptyRefs } };
  if (state.edition.status !== "in_progress")
    return { scene: "welcome", refs: { ...emptyRefs } };
  const m = state.currentMatch;
  if (m) {
    const scene: BroadcastScene =
      m.status === "attempt_active"
        ? m.attempt?.phase === "countdown"
          ? "countdown"
          : "racing"
        : m.status === "provisional" || m.status === "voided_pending_resolution"
          ? "correction"
          : m.status === "presented"
            ? "versus"
            : m.status === "betting_open"
              ? "betting_open"
              : m.status === "repeat"
                ? "repeat"
                : "betting_closed";
    return {
      scene,
      refs: ["correction", "intermission"].includes(scene)
        ? { ...emptyRefs }
        : ["countdown", "racing"].includes(scene)
          ? refs(m)
          : { ...emptyRefs, matchId: m.id },
    };
  }
  const latest = latestResult(state);
  if (latest) return { scene: "victory", refs: refs(latest, true) };
  return { scene: "welcome", refs: { ...emptyRefs } };
}
export async function broadcastRow(c: pg.PoolClient, id: number) {
  return (
    await c.query<BroadcastRow>(
      "SELECT * FROM broadcast_state WHERE edition_id=$1",
      [id],
    )
  ).rows[0];
}
function rowRefs(row: BroadcastRow): BroadcastRefs {
  return {
    matchId: row.match_id,
    attemptId: row.attempt_id,
    revisionId: row.settlement_revision_id,
    participantId: row.featured_participant_id,
  };
}
function sameRefs(a: BroadcastRefs, b: BroadcastRefs) {
  return (
    a.matchId === b.matchId &&
    a.attemptId === b.attemptId &&
    a.revisionId === b.revisionId &&
    a.participantId === b.participantId
  );
}
async function save(
  c: pg.PoolClient,
  id: number,
  scene: BroadcastScene,
  ref: BroadcastRefs,
  mode: BroadcastRow["presentation_mode"],
  now: Date,
) {
  await c.query(
    `INSERT INTO broadcast_state(edition_id,scene,match_id,attempt_id,settlement_revision_id,featured_participant_id,presentation_mode,scene_version,scene_started_at,updated_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,1,$8,$8) ON CONFLICT(edition_id) DO UPDATE SET
    scene=$2,match_id=$3,attempt_id=$4,settlement_revision_id=$5,featured_participant_id=$6,presentation_mode=$7,
    scene_version=broadcast_state.scene_version+1,scene_started_at=$8,updated_at=$8`,
    [
      id,
      scene,
      ref.matchId,
      ref.attemptId,
      ref.revisionId,
      ref.participantId,
      mode,
      now,
    ],
  );
}
/** Start owns the initial welcome, including editions presented on TV beforehand.
 * Reuse the upsert so an existing scene version advances rather than resets. */
export async function initializeBroadcast(
  c: pg.PoolClient,
  id: number,
  now: Date,
) {
  await save(c, id, "welcome", { ...emptyRefs }, "automatic", now);
}
export async function applyBroadcast(
  c: pg.PoolClient,
  state: EditionSnapshot,
  input: BroadcastInput,
  now: Date,
) {
  const row = await broadcastRow(c, state.editionId);
  if (input.expectedSceneVersion !== (row?.scene_version ?? "0"))
    throw new AuthError(409, "STALE_COMMAND");
  let scene: BroadcastScene,
    reference: BroadcastRefs,
    mode: BroadcastRow["presentation_mode"] = "manual";
  if (input.command === "neutral") {
    mode = input.mode ?? "manual";
    const next = automaticScene(state);
    scene =
      mode === "automatic"
        ? next.scene
        : state.edition.pausedAt
          ? "intermission"
          : state.currentMatch?.status === "provisional"
            ? "correction"
            : state.tournament.rounds.length
              ? "bracket"
              : "intermission";
    reference = mode === "automatic" ? next.refs : { ...emptyRefs };
  } else {
    scene = input.command === "replay" ? "victory" : input.scene;
    reference =
      input.command === "replay"
        ? {
            ...emptyRefs,
            matchId: input.matchId,
            attemptId: input.attemptId,
            revisionId: input.revisionId,
          }
        : {
            matchId: input.matchId,
            attemptId: input.attemptId,
            revisionId: input.revisionId,
            participantId: input.participantId,
          };
    const eligible = sceneEligibility(state).find((e) => e.scene === scene);
    if (!eligible?.allowed || !sameRefs(reference, eligible.refs))
      throw new AuthError(409, "INVALID_MATCH_STATE");
  }
  await save(c, state.editionId, scene, reference, mode, now);
}
/** Called in the command transaction. Authoritative phase changes interrupt manual
 * presentation; financial/cosmetic changes preserve compatible presentation. */
export async function reconcileBroadcast(
  c: pg.PoolClient,
  state: EditionSnapshot,
  type: string,
  now: Date,
) {
  const row = await broadcastRow(c, state.editionId);
  if (!row) return;
  const competitionChanged =
    /^(match\.|race\.|result\.|settlement\.|edition\.(paused|resumed|closed))/.test(
      type,
    );
  const eligible = sceneEligibility(state).find((e) => e.scene === row.scene);
  if (
    row.presentation_mode === "manual" &&
    !competitionChanged &&
    eligible?.allowed &&
    sameRefs(rowRefs(row), eligible.refs)
  )
    return;
  const next = automaticScene(state);
  // countdown -> racing is derived from timestamps; unrelated writes don't restart it.
  const sameAttempt =
    row.scene === "countdown" &&
    next.scene === "racing" &&
    row.attempt_id === next.refs.attemptId;
  if (
    (!sameAttempt &&
      (row.scene !== next.scene || !sameRefs(rowRefs(row), next.refs))) ||
    row.presentation_mode !== "automatic"
  )
    await save(c, state.editionId, next.scene, next.refs, "automatic", now);
}
export function broadcastDTO(
  state: EditionSnapshot,
  row: BroadcastRow | undefined,
  now: Date,
) {
  const eligibility = sceneEligibility(state);
  let scene = row?.scene ?? "welcome",
    reference = row ? rowRefs(row) : { ...emptyRefs };
  if (
    scene === "countdown" &&
    state.currentMatch?.attempt?.id === reference.attemptId &&
    state.currentMatch.attempt.phase !== "countdown"
  )
    scene = "racing";
  const eligible = eligibility.find((e) => e.scene === scene);
  // Safety net for old rows and reversed/missing references: no obsolete winner
  // survives even if a notification was lost or an old process wrote the row.
  if (!eligible?.allowed || !sameRefs(reference, eligible.refs)) {
    scene = "correction";
    reference = { ...emptyRefs };
  }
  const match = allMatches(state).find((m) => m.id === reference.matchId);
  let sceneData: unknown;
  switch (scene) {
    case "welcome":
      sceneData = { scene, title: state.edition.title };
      break;
    case "bracket":
    case "draw":
      sceneData = { scene, tournament: state.tournament };
      break;
    case "leaderboard": {
      const result = match?.result;
      const transition =
        result?.revisionId &&
        result.rankingBefore &&
        result.rankingAfter &&
        state.ranking.every((r) =>
          result.rankingAfter?.some(
            (a) =>
              a.participantId === r.participantId &&
              a.wealth === r.wealth &&
              a.rank === r.rank,
          ),
        )
          ? {
              revisionId: result.revisionId,
              before: result.rankingBefore,
              after: result.rankingAfter,
            }
          : null;
      sceneData = { scene, ranking: state.ranking, transition };
      break;
    }
    case "victory":
    case "upset": {
      const result = match?.result;
      const winner =
        result?.winnerId === result?.profileA.id
          ? result?.profileA
          : result?.profileB;
      sceneData = { scene, match, winner };
      break;
    }
    case "race_champion":
    case "coin_champion":
    case "awards":
    case "closing":
      sceneData = { scene, championships: state.championships };
      break;
    case "correction":
    case "intermission":
      sceneData = {
        scene,
        message:
          scene === "correction"
            ? "Resultado en revisión · Esperando confirmación oficial"
            : "En breve · Esperando al organizador",
      };
      break;
    default:
      sceneData = { scene, match };
  }
  return BroadcastSnapshot.parse({
    editionId: state.editionId,
    stateVersion: state.stateVersion,
    sceneVersion: state.sceneVersion,
    serverTime: now.toISOString(),
    sceneStartedAt: row?.scene_started_at.toISOString() ?? now.toISOString(),
    mode: row?.presentation_mode ?? "automatic",
    scene,
    refs: reference,
    sceneData,
    currentCompetitionState: state,
    eligibility,
  });
}
