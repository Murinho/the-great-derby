import { z } from "zod";
import {
  Coins,
  Elo,
  Id,
  OperationId,
  SceneVersion,
  StateVersion,
  Timestamp,
} from "./index.js";
import { Character, ProfileInput } from "./auth.js";
const DisplayName = ProfileInput.shape.defaultDisplayName;
const Nickname = ProfileInput.shape.defaultNickname;
export const EditionStatus = z.enum([
  "draft",
  "prepared",
  "in_progress",
  "completed",
]);
export const RatingSource = z.enum([
  "new_default",
  "historical_manual",
  "carried_forward",
  "custom",
]);
export const InitialRating = Elo.refine((v) => {
  if (!/^[0-9]+\.[0-9]{12}$/.test(v)) return false;
  const n = BigInt(v.replace(".", ""));
  return n >= 100000000000000n && n <= 4000000000000000n;
});
export const VersionInput = z.strictObject({
  expectedStateVersion: StateVersion,
});
export const CreateEditionInput = z.strictObject({
  year: z.number().int().min(1).max(32767),
  title: z.string().trim().min(1).max(120),
});
export const EditionPatch = z.strictObject({
  expectedStateVersion: StateVersion,
  title: z.string().trim().min(1).max(120),
});
const ratingFields = {
  canRace: z.boolean(),
  canBet: z.boolean(),
  initialRating: InitialRating.nullable(),
  ratingSource: RatingSource.nullable(),
  ratingSourceEditionId: Id.nullable(),
};
export const AddRosterInput = z.strictObject({
  expectedStateVersion: StateVersion,
  participantId: Id,
  ...ratingFields,
});
// Cosmetic admin patches before start also save permanent profile defaults.
// Omitted cosmetics leave defaults unchanged; eligibility/rating never become global.
export const RosterPatch = z
  .strictObject({
    expectedStateVersion: StateVersion,
    canRace: z.boolean().optional(),
    canBet: z.boolean().optional(),
    initialRating: InitialRating.nullable().optional(),
    ratingSource: RatingSource.nullable().optional(),
    ratingSourceEditionId: Id.nullable().optional(),
    displayName: DisplayName.optional(),
    nickname: Nickname.optional(),
    character: Character.optional(),
  })
  .refine((v) => Object.keys(v).length > 1);
export const EditionProfilePatch = z
  .strictObject({
    displayName: DisplayName.optional(),
    nickname: Nickname.optional(),
    character: Character.optional(),
  })
  .refine((v) => Object.keys(v).length > 0);
export const OrderInput = z.strictObject({
  expectedStateVersion: StateVersion,
  roundNumber: z.number().int().min(1).max(32767),
  orderedMatchIds: z.array(Id).min(1),
});
export const EditionParams = z.strictObject({
  editionId: z.coerce.number().pipe(Id),
});
export const RosterParams = EditionParams.extend({
  participantId: z.coerce.number().pipe(Id),
});
export const OperationParams = z.strictObject({ operationId: OperationId });
export const CommandHeaders = z.object({ "idempotency-key": OperationId });
export const DeleteHeaders = CommandHeaders.extend({
  "if-match": z
    .string()
    .regex(/^"(0|[1-9][0-9]*)"$/)
    .refine((v) => StateVersion.safeParse(v.slice(1, -1)).success),
});
export const EditionDTO = z.strictObject({
  id: Id,
  year: z.number().int(),
  title: z.string(),
  status: EditionStatus,
  pausedAt: Timestamp.nullable(),
});
export const EditionsDTO = z.array(EditionDTO);
export const PublicParticipant = z.strictObject({
  id: Id,
  displayName: DisplayName,
  nickname: Nickname,
  character: Character,
  canRace: z.boolean(),
  canBet: z.boolean(),
  rating: Elo.nullable(),
  sportingStatus: z.enum(["spectator", "competing", "eliminated", "champion"]),
});
export const RosterDTO = PublicParticipant.extend({
  initialRating: InitialRating.nullable(),
  ratingSource: RatingSource.nullable(),
  ratingSourceEditionId: Id.nullable(),
});
export const SlotDTO = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("participant"), participantId: Id }),
  z.strictObject({ kind: z.literal("winner"), matchId: Id }),
]);
export const MatchDTO = z.strictObject({
  id: Id,
  roundNumber: z.number().int().positive(),
  bracketPosition: z.number().int().positive(),
  order: z.number().int().positive(),
  a: SlotDTO,
  b: SlotDTO,
  status: z.enum([
    "scheduled",
    "presented",
    "betting_open",
    "betting_closed",
    "attempt_active",
    "repeat",
    "provisional",
    "settled",
    "locked",
    "voided_pending_resolution",
  ]),
  odds: z.null(),
  result: z.null(),
  attempt: z.null(),
});
export const TournamentDTO = z.strictObject({
  confirmedAt: Timestamp.nullable(),
  rounds: z.array(
    z.strictObject({
      roundNumber: z.number().int().positive(),
      matches: z.array(MatchDTO),
    }),
  ),
  byes: z.array(
    z.strictObject({
      participantId: Id,
      roundNumber: z.literal(1),
      destinationMatchId: Id,
      destinationSlot: z.union([z.literal(1), z.literal(2)]),
    }),
  ),
});
export const RankingRow = z.strictObject({
  participantId: Id,
  displayName: DisplayName,
  wealth: Coins,
  rank: z.number().int().positive(),
  championshipEligible: z.boolean(),
});
export const EditionSnapshot = z.strictObject({
  editionId: Id,
  stateVersion: StateVersion,
  sceneVersion: SceneVersion,
  serverTime: Timestamp,
  edition: EditionDTO,
  rules: z.strictObject({
    rulesVersion: z.string(),
    initialCoins: z.literal(1000),
    eloK: z.literal(32),
    eloScale: z.literal(400),
    raceDurationSeconds: z.literal(120),
    countdownSeconds: z.literal(3),
  }),
  participants: z.array(PublicParticipant),
  tournament: TournamentDTO,
  currentMatch: MatchDTO.nullable(),
  nextMatch: MatchDTO.nullable(),
  ranking: z.array(RankingRow),
  championships: z.strictObject({
    final: z.boolean(),
    raceChampionId: Id.nullable(),
    coinChampionIds: z.array(Id),
  }),
});
export const AllowedActions = z.array(
  z.strictObject({
    command: z.enum([
      "configure",
      "roster",
      "generate",
      "confirm",
      "order",
      "start",
    ]),
    allowed: z.boolean(),
    reason: z.string().nullable(),
  }),
);
export const AdminSnapshot = z.strictObject({
  publicState: EditionSnapshot,
  config: EditionSnapshot.shape.rules,
  roster: z.array(RosterDTO),
  allowedActions: AllowedActions,
  activeAttempt: z.null(),
  provisionalResult: z.null(),
  bettingCount: z.literal(0),
  activeBets: z.array(z.never()),
  rollbackEligibility: z.strictObject({
    targetRevisionId: z.null(),
    allowed: z.literal(false),
    reason: z.string(),
  }),
  recentSettlements: z.array(z.never()),
  broadcastControl: z.strictObject({
    scene: z.literal("welcome").nullable(),
    sceneVersion: SceneVersion,
  }),
});
export const CommandType = z.enum([
  "edition.created",
  "edition.updated",
  "roster.added",
  "roster.updated",
  "roster.removed",
  "bracket.generated",
  "bracket.confirmed",
  "bracket.ordered",
  "edition.started",
  "profile.updated",
]);
export const CommandReceipt = z.strictObject({
  operationId: OperationId,
  committedAt: Timestamp,
  stateVersion: StateVersion,
  sceneVersion: SceneVersion,
  result: z.strictObject({
    editionId: Id,
    participantId: Id.optional(),
    command: CommandType,
  }),
});
export const OperationDTO = z.strictObject({
  originalHttpStatus: z.union([z.literal(200), z.literal(201)]),
  operationType: CommandType,
  receipt: CommandReceipt,
});
export const StateChanged = z.strictObject({
  editionId: Id,
  stateVersion: StateVersion,
  sceneVersion: SceneVersion,
});
export const Heartbeat = StateChanged.extend({ serverTime: Timestamp });
export const SessionRevoked = z.strictObject({
  reason: z.enum(["expired", "revoked", "scope_lost"]),
});
export type EditionSnapshot = z.infer<typeof EditionSnapshot>;
export type AdminSnapshot = z.infer<typeof AdminSnapshot>;
export type CommandReceipt = z.infer<typeof CommandReceipt>;
export type CommandType = z.infer<typeof CommandType>;
export type StateChanged = z.infer<typeof StateChanged>;

StateChanged.meta({ id: "StateChangedEvent" });
Heartbeat.meta({ id: "HeartbeatEvent" });
SessionRevoked.meta({ id: "SessionRevokedEvent" });
