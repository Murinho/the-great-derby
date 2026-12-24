import { z } from "zod";
import { Photo, ProfileInput } from "./auth.js";
import { ELO_K, ELO_MAX, ELO_MIN } from "./elo-policy.js";
import {
  Coins,
  Elo,
  Id,
  LedgerDelta,
  MultiplierCents,
  OperationId,
  PositiveCoins,
  PowerFactor,
  Probability,
  SceneVersion,
  StateVersion,
  Timestamp,
} from "./index.js";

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
  return n >= BigInt(ELO_MIN) * 10n ** 12n && n <= BigInt(ELO_MAX) * 10n ** 12n;
});
export const VersionInput = z.strictObject({
  expectedStateVersion: StateVersion,
});
export const PauseInput = VersionInput.extend({
  reason: z.string().trim().min(1).max(1000),
});
export const VoidInput = PauseInput.extend({
  expectedAttemptId: Id.nullable(),
  confirm: z.literal(true),
});
export const RollbackInput = PauseInput.extend({
  targetRevisionId: Id,
  confirm: z.literal(true),
});
export const BettorStatistics = z.strictObject({
  won: z.number().int().nonnegative(),
  lost: z.number().int().nonnegative(),
  accuracy: z
    .string()
    .regex(/^-?[0-9]+\.[0-9]{2}$/)
    .nullable(),
  currentStreak: z.number().int().nonnegative(),
  maxStreak: z.number().int().nonnegative(),
  settledStake: Coins,
  netProfit: LedgerDelta,
  roi: z
    .string()
    .regex(/^-?[0-9]+\.[0-9]{2}$/)
    .nullable(),
  largestRise: z.number().int().nonnegative(),
  largestRecovery: z.number().int().nonnegative(),
});
export const RunnerStatistics = z.strictObject({
  participantId: Id,
  physicalWins: z.number().int().nonnegative(),
  physicalLosses: z.number().int().nonnegative(),
  attempts: z.number().int().nonnegative(),
  byes: z.number().int().nonnegative(),
  forfeitsWon: z.number().int().nonnegative(),
  forfeitsLost: z.number().int().nonnegative(),
  initialElo: Elo,
  currentElo: Elo,
  finalElo: Elo.nullable(),
  fastestFinishMs: z.number().int().nonnegative().nullable(),
  path: z.array(
    z.strictObject({
      matchId: Id,
      opponentId: Id,
      kind: z.enum(["physical", "forfeit"]),
      won: z.boolean(),
    }),
  ),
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
  })
  .refine((v) => Object.keys(v).length > 1);
export const EditionProfilePatch = z
  .strictObject({
    displayName: DisplayName.optional(),
    nickname: Nickname.optional(),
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
  photo: Photo.nullable().default(null),
  canRace: z.boolean(),
  canBet: z.boolean(),
  rating: Elo.nullable(),
  sportingStatus: z.enum(["spectator", "competing", "eliminated", "champion"]),
});
export const RosterDTO = PublicParticipant.extend({
  initialRating: Elo.nullable(),
  ratingSource: RatingSource.nullable(),
  ratingSourceEditionId: Id.nullable(),
});
export const SlotDTO = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("participant"), participantId: Id }),
  z.strictObject({ kind: z.literal("winner"), matchId: Id }),
]);
export const FrozenOdds = z.strictObject({
  ratingA: Elo,
  ratingB: Elo,
  probabilityA: Probability,
  probabilityB: Probability,
  multiplierACents: MultiplierCents,
  multiplierBCents: MultiplierCents,
  profileA: PublicParticipant,
  profileB: PublicParticipant,
});
export const BetInput = z.strictObject({
  selectedParticipantId: Id,
  amount: PositiveCoins,
  powerFactor: PowerFactor,
});
export const DelegatedBetInput = BetInput.extend({
  ownerId: Id,
  delegatedConsent: z.literal(true),
});
export const CloseBettingInput = z.strictObject({
  expectedState: z.literal("betting_open"),
});
export const MatchParams = EditionParams.extend({
  matchId: z.coerce.number().pipe(Id),
});
export const BetDTO = z.strictObject({
  id: Id,
  matchId: Id,
  ownerId: Id,
  selectedParticipantId: Id,
  amount: PositiveCoins,
  multiplierCents: MultiplierCents,
  powerFactor: PowerFactor,
  status: z.enum(["confirmed", "won", "lost", "voided"]),
  payout: Coins.nullable(),
  revisionId: Id.nullable(),
});
export const ParticipantSnapshot = z.strictObject({
  editionId: Id,
  stateVersion: StateVersion,
  sceneVersion: SceneVersion,
  serverTime: Timestamp,
  identity: PublicParticipant,
  wallet: z
    .strictObject({ available: Coins, committed: Coins, wealth: Coins })
    .nullable(),
  powers: z.array(
    z.strictObject({
      factor: z.union([z.literal(2), z.literal(3)]),
      status: z.enum(["available", "reserved", "consumed"]),
    }),
  ),
  currentBet: BetDTO.nullable(),
  betHistory: z.array(BetDTO),
  walletTransactions: z.array(
    z.strictObject({
      id: Id,
      kind: z.enum([
        "initial_credit",
        "bet_reserved",
        "bet_won",
        "bet_lost",
        "bet_refunded",
        "settlement_reversed",
      ]),
      availableDelta: LedgerDelta,
      committedDelta: LedgerDelta,
      availableAfter: Coins,
      matchId: Id.nullable(),
      betId: Id.nullable(),
      revisionId: Id.nullable(),
      operationId: OperationId,
      timestamp: Timestamp,
    }),
  ),
  personalStatistics: BettorStatistics.extend({
    confirmed: z.number().int().nonnegative(),
  }),
});
export const AdminParticipantDetail = ParticipantSnapshot.extend({
  account: z
    .strictObject({
      id: Id,
      role: z.enum(["player", "admin"]),
      disabled: z.boolean(),
    })
    .nullable(),
});
export const RetryReason = z.enum([
  "timeout",
  "both_failed",
  "tie",
  "false_start",
  "external_interference",
  "arbitration_uncertain",
  "other",
]);
export const StartAttemptInput = VersionInput.extend({
  expectedState: z.enum(["betting_closed", "repeat"]),
});
export const AttemptInput = VersionInput.extend({ expectedAttemptId: Id });
export const RepeatInput = AttemptInput.extend({
  reason: RetryReason,
  explanation: z.string().trim().min(1).max(1000).optional(),
}).refine((v) => v.reason !== "other" || !!v.explanation);
const measurement = {
  observedFinishMs: z.number().int().min(0).max(120000).nullable(),
  timingMethod: z.string().trim().min(1).max(40).nullable(),
};
export const ProvisionalInput = z
  .discriminatedUnion("kind", [
    VersionInput.extend({
      kind: z.literal("physical"),
      winnerId: Id,
      expectedAttemptId: Id,
      ...measurement,
    }),
    VersionInput.extend({
      kind: z.literal("forfeit"),
      winnerId: Id,
      expectedAttemptId: Id.nullable(),
      reason: z.string().trim().min(1).max(1000),
    }),
  ])
  .refine(
    (v) =>
      v.kind !== "physical" ||
      (v.observedFinishMs === null) === (v.timingMethod === null),
  );
export const SettleInput = VersionInput.extend({
  expectedRevision: z.number().int().min(0),
  expectedWinnerId: Id,
  expectedAttemptId: Id.nullable(),
});
export const AttemptDTO = z.strictObject({
  id: Id,
  attemptNumber: z.number().int().positive(),
  status: z.enum([
    "active",
    "cancelled_before_start",
    "repeated",
    "completed",
    "abandoned",
  ]),
  countdownStartedAt: Timestamp,
  startsAt: Timestamp,
  deadlineAt: Timestamp,
  endedAt: Timestamp.nullable(),
  terminationReason: z.string().nullable(),
  phase: z.enum(["countdown", "racing", "expired", "ended"]),
});
export const RankingRow = z.strictObject({
  participantId: Id,
  displayName: DisplayName,
  wealth: Coins,
  rank: z.number().int().positive(),
  championshipEligible: z.boolean(),
});
export const LeaderboardSnapshot = z.strictObject({
  schemaVersion: z.literal(1),
  ranking: z.array(RankingRow),
});
export const ResultDTO = z.strictObject({
  kind: z.enum(["physical", "forfeit"]),
  winnerId: Id,
  attemptId: Id.nullable(),
  ...measurement,
  revisionId: Id.nullable(),
  revisionNumber: z.number().int().positive().nullable(),
  ratingABefore: Elo,
  ratingBBefore: Elo,
  ratingAAfter: Elo.nullable(),
  ratingBAfter: Elo.nullable(),
  processedPredictions: z.number().int().nonnegative().nullable(),
  profileA: PublicParticipant,
  profileB: PublicParticipant,
  rankingBefore: z.array(RankingRow).nullable(),
  rankingAfter: z.array(RankingRow).nullable(),
});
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
  odds: FrozenOdds.nullable(),
  result: ResultDTO.nullable(),
  attempt: AttemptDTO.nullable(),
  attempts: z.array(AttemptDTO).default([]),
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
export const Championships = z.strictObject({
  final: z.boolean(),
  raceChampionId: Id.nullable(),
  raceRunnerUpId: Id.nullable(),
  coinChampionIds: z.array(Id),
  doubleCrownIds: z.array(Id),
});
export const FinalSnapshot = z.strictObject({
  schemaVersion: z.literal(1),
  stateVersion: StateVersion,
  sceneVersion: SceneVersion,
  championships: Championships,
  leaderboard: z.array(
    RankingRow.extend({
      delta: z.number().int(),
      statistics: BettorStatistics,
    }),
  ),
  finalRatings: z.array(RunnerStatistics),
  participantProfiles: z.array(PublicParticipant),
  achievements: z.array(z.never()),
});
export const Reconciliation = z.strictObject({
  editionId: Id,
  stateVersion: StateVersion,
  sceneVersion: SceneVersion,
  serverTime: Timestamp,
  ok: z.boolean(),
  issues: z.array(
    z.strictObject({
      category: z.enum([
        "wallet_ledger",
        "reservations",
        "initial_credit",
        "wallet_coverage",
        "power_use",
        "revision",
        "compensation",
        "scope",
        "bracket",
        "elo",
      ]),
      references: z.array(Id),
      message: z.string(),
    }),
  ),
});
export const RecoveryRevision = z.strictObject({
  id: Id,
  revisionNumber: z.number().int().positive(),
  kind: z.enum(["void", "reversal"]),
  reversesRevisionId: Id.nullable(),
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
    eloK: z.literal(ELO_K),
    eloScale: z.number().int().positive(),
    raceDurationSeconds: z.literal(120),
    countdownSeconds: z.literal(3),
  }),
  participants: z.array(PublicParticipant),
  tournament: TournamentDTO,
  currentMatch: MatchDTO.nullable(),
  nextMatch: MatchDTO.nullable(),
  ranking: z.array(RankingRow),
  championships: Championships,
  leaderboard: z.array(
    RankingRow.extend({
      delta: z.number().int(),
      statistics: BettorStatistics,
    }),
  ),
  runnerStatistics: z.array(RunnerStatistics),
});
export const AllowedActions = z.array(
  z.strictObject({
    command: z.enum([
      "pause",
      "resume",
      "void",
      "reschedule",
      "rollback",
      "close",
      "configure",
      "roster",
      "generate",
      "confirm",
      "order",
      "start",
      "present",
      "open-betting",
      "close-betting",
      "start-attempt",
      "cancel-countdown",
      "repeat",
      "provisional-result",
      "settle",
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
  activeAttempt: AttemptDTO.nullable(),
  provisionalResult: ResultDTO.extend({
    reason: z.string().nullable(),
  }).nullable(),
  bettingCount: z.number().int().nonnegative(),
  activeBets: z.array(BetDTO),
  rollbackEligibility: z.strictObject({
    targetRevisionId: Id.nullable(),
    allowed: z.boolean(),
    reason: z.string(),
  }),
  recentSettlements: z.array(ResultDTO),
  broadcastControl: z.strictObject({
    scene: z.string().nullable(),
    sceneVersion: SceneVersion,
  }),
});
export const CommandType = z.enum([
  "broadcast.changed",
  "edition.paused",
  "edition.resumed",
  "edition.closed",
  "match.voided",
  "match.rescheduled",
  "settlement.reversed",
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
  "match.presented",
  "match.betting_opened",
  "match.betting_closed",
  "bet.confirmed",
  "bet.delegated",
  "race.started",
  "race.cancelled",
  "race.repeated",
  "result.provisional",
  "settlement.confirmed",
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
    matchId: Id.optional(),
    bet: BetDTO.optional(),
    attempt: AttemptDTO.optional(),
    revision: ResultDTO.optional(),
    recoveryRevision: RecoveryRevision.optional(),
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

/** Logical edition archive. Every property is allowlisted; operation bodies,
 * accounts and sessions are deliberately absent. */
export const LogicalExport = z.strictObject({
  initialLeaderboard: LeaderboardSnapshot.nullable(),
  schemaVersion: z.literal(1),
  editionId: Id,
  stateVersion: StateVersion,
  sceneVersion: SceneVersion,
  exportedAt: Timestamp,
  edition: EditionDTO,
  rules: EditionSnapshot.shape.rules,
  participants: z.array(RosterDTO),
  tournament: TournamentDTO,
  matches: z.array(
    z.strictObject({
      id: Id,
      nextMatchId: Id.nullable(),
      nextMatchSlot: z.union([z.literal(1), z.literal(2)]).nullable(),
      ratingABefore: Elo.nullable(),
      ratingBBefore: Elo.nullable(),
      profileA: PublicParticipant.nullable(),
      profileB: PublicParticipant.nullable(),
      bettingOpenedAt: Timestamp.nullable(),
      bettingClosedAt: Timestamp.nullable(),
    }),
  ),
  wallets: z.array(
    z.strictObject({ participantId: Id, available: Coins, committed: Coins }),
  ),
  bets: z.array(BetDTO),
  ledger: z.array(
    z.strictObject({
      id: Id,
      participantId: Id,
      kind: ParticipantSnapshot.shape.walletTransactions.element.shape.kind,
      availableDelta: LedgerDelta,
      committedDelta: LedgerDelta,
      matchId: Id.nullable(),
      betId: Id.nullable(),
      revisionId: Id.nullable(),
      compensatesTransactionId: Id.nullable(),
      operationId: OperationId,
      timestamp: Timestamp,
    }),
  ),
  revisions: z.array(
    z.strictObject({
      id: Id,
      matchId: Id,
      revisionNumber: z.number().int().positive(),
      kind: z.enum(["physical", "forfeit", "void", "reversal"]),
      effective: z.boolean(),
      winnerId: Id.nullable(),
      attemptId: Id.nullable(),
      ratingAAfter: Elo.nullable(),
      ratingBAfter: Elo.nullable(),
      observedFinishMs: z.number().int().nullable(),
      timingMethod: z.string().nullable(),
      reversesRevisionId: Id.nullable(),
      reason: z.string().nullable(),
      rankingBefore: LeaderboardSnapshot,
      rankingAfter: LeaderboardSnapshot,
      operationId: OperationId,
      timestamp: Timestamp,
    }),
  ),
  leaderboard: EditionSnapshot.shape.leaderboard,
  runnerStatistics: z.array(RunnerStatistics),
  championships: Championships,
  finalSnapshot: FinalSnapshot.nullable(),
  reconciliation: Reconciliation,
  audit: z.array(
    z.strictObject({
      id: Id,
      actorAccountId: Id.nullable(),
      operationId: OperationId.nullable(),
      action: z.string(),
      targetType: z.string().nullable(),
      targetId: Id.nullable(),
      reason: z.string().nullable(),
      timestamp: Timestamp,
    }),
  ),
});

/** Exact persisted scene catalog. Optional P1 entries remain visible but disabled. */
export const BroadcastScene = z.enum([
  "welcome",
  "participant_intro",
  "draw",
  "bracket",
  "versus",
  "betting_open",
  "betting_closed",
  "countdown",
  "racing",
  "repeat",
  "victory",
  "upset",
  "leaderboard",
  "grand_final",
  "race_champion",
  "coin_champion",
  "awards",
  "closing",
  "intermission",
  "correction",
]);
export const PresentationMode = z.enum(["automatic", "manual"]);
export const BroadcastRefs = z.strictObject({
  matchId: Id.nullable(),
  attemptId: Id.nullable(),
  revisionId: Id.nullable(),
  participantId: Id.nullable(),
});
const sceneGuard = { expectedSceneVersion: SceneVersion };
export const BroadcastInput = z.discriminatedUnion("command", [
  z.strictObject({
    command: z.literal("set_scene"),
    ...sceneGuard,
    scene: BroadcastScene,
    ...BroadcastRefs.shape,
  }),
  z.strictObject({
    command: z.literal("replay"),
    ...sceneGuard,
    matchId: Id,
    attemptId: Id.nullable(),
    revisionId: Id,
  }),
  z.strictObject({
    command: z.literal("neutral"),
    ...sceneGuard,
    mode: PresentationMode.optional(),
  }),
]);
const matchScene = { match: MatchDTO };
export const BroadcastSceneData = z.discriminatedUnion("scene", [
  z.strictObject({ scene: z.literal("welcome"), title: z.string() }),
  z.strictObject({
    scene: z.literal("participant_intro"),
    participant: PublicParticipant,
  }),
  z.strictObject({ scene: z.literal("draw"), tournament: TournamentDTO }),
  z.strictObject({ scene: z.literal("bracket"), tournament: TournamentDTO }),
  z.strictObject({ scene: z.literal("versus"), ...matchScene }),
  z.strictObject({ scene: z.literal("betting_open"), ...matchScene }),
  z.strictObject({ scene: z.literal("betting_closed"), ...matchScene }),
  z.strictObject({ scene: z.literal("countdown"), ...matchScene }),
  z.strictObject({ scene: z.literal("racing"), ...matchScene }),
  z.strictObject({ scene: z.literal("repeat"), ...matchScene }),
  z.strictObject({
    scene: z.literal("victory"),
    ...matchScene,
    winner: PublicParticipant,
  }),
  z.strictObject({
    scene: z.literal("upset"),
    ...matchScene,
    winner: PublicParticipant,
  }),
  z.strictObject({
    scene: z.literal("leaderboard"),
    ranking: z.array(RankingRow),
    transition: z
      .strictObject({
        revisionId: Id,
        before: z.array(RankingRow),
        after: z.array(RankingRow),
      })
      .nullable(),
  }),
  z.strictObject({ scene: z.literal("grand_final"), ...matchScene }),
  z.strictObject({
    scene: z.literal("race_champion"),
    championships: Championships,
  }),
  z.strictObject({
    scene: z.literal("coin_champion"),
    championships: Championships,
  }),
  z.strictObject({ scene: z.literal("awards"), championships: Championships }),
  z.strictObject({ scene: z.literal("closing"), championships: Championships }),
  z.strictObject({ scene: z.literal("intermission"), message: z.string() }),
  z.strictObject({ scene: z.literal("correction"), message: z.string() }),
]);
export const SceneEligibility = z.strictObject({
  scene: BroadcastScene,
  allowed: z.boolean(),
  reason: z.string().nullable(),
  refs: BroadcastRefs,
});
export const BroadcastSnapshot = z
  .strictObject({
    editionId: Id,
    stateVersion: StateVersion,
    sceneVersion: SceneVersion,
    serverTime: Timestamp,
    sceneStartedAt: Timestamp,
    mode: PresentationMode,
    scene: BroadcastScene,
    sceneData: BroadcastSceneData,
    refs: BroadcastRefs,
    currentCompetitionState: EditionSnapshot,
    eligibility: z.array(SceneEligibility),
  })
  .refine(
    (v) =>
      v.scene === v.sceneData.scene &&
      v.stateVersion === v.currentCompetitionState.stateVersion &&
      v.sceneVersion === v.currentCompetitionState.sceneVersion,
  );
export type BroadcastScene = z.infer<typeof BroadcastScene>;
export type BroadcastInput = z.infer<typeof BroadcastInput>;
export type BroadcastRefs = z.infer<typeof BroadcastRefs>;
export type BroadcastSnapshot = z.infer<typeof BroadcastSnapshot>;
export type SceneEligibility = z.infer<typeof SceneEligibility>;

// Edition-scoped TV soundtrack. Audio bytes never enter snapshots.
export const MAX_BROADCAST_AUDIO_BYTES = 20 * 1024 * 1024;
export const MAX_BROADCAST_TRACKS = 20;
export const BroadcastTrack = z.object({
  id: z.uuid(),
  title: z.string().min(1).max(160),
  mimeType: z.enum(["audio/mpeg", "audio/wav"]),
  bytes: z.number().int().positive().max(MAX_BROADCAST_AUDIO_BYTES),
});
export type BroadcastTrack = z.infer<typeof BroadcastTrack>;
export const BroadcastTracks = z
  .array(BroadcastTrack)
  .max(MAX_BROADCAST_TRACKS);

export const BroadcastAudioPlayback = z.object({
  version: StateVersion,
  trackId: z.uuid().nullable(),
  playing: z.boolean(),
  volume: z.number().int().min(0).max(100),
  transportVersion: StateVersion,
  updatedAt: z.iso.datetime(),
  serverTime: z.iso.datetime(),
});
export type BroadcastAudioPlayback = z.infer<typeof BroadcastAudioPlayback>;
export const BroadcastAudioCommand = z.discriminatedUnion("command", [
  z.object({ command: z.literal("select"), trackId: z.uuid().nullable() }),
  z.object({ command: z.literal("play") }),
  z.object({ command: z.literal("pause") }),
  z.object({
    command: z.literal("volume"),
    volume: z.number().int().min(0).max(100),
  }),
]);
export type BroadcastAudioCommand = z.infer<typeof BroadcastAudioCommand>;
export const BroadcastAudioInput = z.intersection(
  z.object({ expectedVersion: StateVersion }),
  BroadcastAudioCommand,
);
export type BroadcastAudioInput = z.infer<typeof BroadcastAudioInput>;
