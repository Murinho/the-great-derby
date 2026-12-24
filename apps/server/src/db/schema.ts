import { ELO_K, ELO_SCALE } from "@derby/contracts";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  type PgTableExtraConfigValue,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
export const accountRole = pgEnum("account_role", ["player", "admin"]);
export const sessionKind = pgEnum("session_kind", ["account", "family_viewer"]);
export const editionStatus = pgEnum("edition_status", [
  "draft",
  "prepared",
  "in_progress",
  "completed",
]);
export const ratingSource = pgEnum("rating_source", [
  "new_default",
  "historical_manual",
  "carried_forward",
  "custom",
]);
export const matchStatus = pgEnum("match_status", [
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
]);
export const resultKind = pgEnum("result_kind", ["physical", "forfeit"]);
export const attemptStatus = pgEnum("attempt_status", [
  "active",
  "cancelled_before_start",
  "repeated",
  "completed",
  "abandoned",
]);
export const betOrigin = pgEnum("bet_origin", ["self", "delegated"]);
export const betStatus = pgEnum("bet_status", [
  "confirmed",
  "won",
  "lost",
  "voided",
]);
export const walletTransactionKind = pgEnum("wallet_transaction_kind", [
  "initial_credit",
  "bet_reserved",
  "bet_won",
  "bet_lost",
  "bet_refunded",
  "settlement_reversed",
]);
export const settlementKind = pgEnum("settlement_kind", [
  "physical",
  "forfeit",
  "void",
  "reversal",
]);
export const broadcastScene = pgEnum("broadcast_scene", [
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
export const participants = pgTable(
  "participants",
  {
    id: integer("id").generatedAlwaysAsIdentity().notNull(),
    defaultDisplayName: varchar("default_display_name", {
      length: 80,
    }).notNull(),
    defaultNickname: varchar("default_nickname", { length: 40 }),
    defaultCharacter: jsonb("default_character").notNull().default({}),
    photoKey: uuid("photo_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    primaryKey({ name: "pk_participants", columns: [t.id] }),
    check("ck_participants_name", sql`length(trim(default_display_name)) > 0`),
  ],
);
export const accounts = pgTable(
  "accounts",
  {
    id: integer("id").generatedAlwaysAsIdentity().notNull(),
    participantId: integer("participant_id"),
    accessCodeDigest: bytea("access_code_digest").notNull(),
    pinHash: text("pin_hash").notNull(),
    role: accountRole("role").notNull().default("player"),
    credentialVersion: integer("credential_version").notNull().default(1),
    failedLoginAttempts: integer("failed_login_attempts").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "fk_accounts_participant_id",
      columns: [t.participantId],
      foreignColumns: [participants.id],
    }).onDelete("restrict"),
    primaryKey({ name: "pk_accounts", columns: [t.id] }),
    unique("uq_accounts_participant_id").on(t.participantId),
    unique("uq_accounts_access_code_digest").on(t.accessCodeDigest),
    check(
      "ck_accounts_player",
      sql`role <> 'player' OR participant_id IS NOT NULL`,
    ),
    check(
      "ck_accounts_counters",
      sql`credential_version > 0 AND failed_login_attempts >= 0`,
    ),
  ],
);
export const sessions = pgTable(
  "sessions",
  {
    id: integer("id").generatedAlwaysAsIdentity().notNull(),
    tokenHash: bytea("token_hash").notNull(),
    accountId: integer("account_id"),
    editionId: integer("edition_id"),
    kind: sessionKind("kind").notNull(),
    credentialVersion: integer("credential_version"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "fk_sessions_account_id",
      columns: [t.accountId],
      foreignColumns: [accounts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_sessions_edition_id",
      columns: [t.editionId],
      foreignColumns: [editions.id],
    }).onDelete("restrict"),
    primaryKey({ name: "pk_sessions", columns: [t.id] }),
    unique("uq_sessions_token_hash").on(t.tokenHash),
    check(
      "ck_sessions_kind",
      sql`(kind = 'account' AND account_id IS NOT NULL AND credential_version IS NOT NULL AND credential_version > 0) OR (kind = 'family_viewer' AND edition_id IS NOT NULL AND account_id IS NULL AND credential_version IS NULL)`,
    ),
    check("ck_sessions_expiry", sql`expires_at > created_at`),
    index("ix_sessions_account_id").on(t.accountId),
    index("ix_sessions_expires_at").on(t.expiresAt),
  ],
);
export const editions = pgTable(
  "editions",
  {
    id: integer("id").generatedAlwaysAsIdentity().notNull(),
    year: smallint("year").notNull(),
    title: varchar("title", { length: 120 }).notNull(),
    status: editionStatus("status").notNull().default("draft"),
    rulesVersion: varchar("rules_version", { length: 40 }).notNull(),
    initialCoins: integer("initial_coins").notNull().default(1000),
    eloK: smallint("elo_k").notNull().default(ELO_K),
    eloScale: smallint("elo_scale").notNull().default(ELO_SCALE),
    raceDurationSeconds: smallint("race_duration_seconds")
      .notNull()
      .default(120),
    countdownSeconds: smallint("countdown_seconds").notNull().default(3),
    stateVersion: bigint("state_version", { mode: "bigint" })
      .notNull()
      .default(sql`0`),
    bracketConfirmedAt: timestamp("bracket_confirmed_at", {
      withTimezone: true,
    }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    initialLeaderboard: jsonb("initial_leaderboard"),
    finalSnapshot: jsonb("final_snapshot"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    primaryKey({ name: "pk_editions", columns: [t.id] }),
    check("ck_editions_state_version", sql`state_version >= 0`),
    unique("uq_editions_year").on(t.year),
    uniqueIndex("ux_editions_one_running")
      .on(t.status)
      .where(sql`status = 'in_progress'`),
    check(
      "ck_editions_positive",
      sql`year > 0 AND initial_coins > 0 AND elo_k > 0 AND elo_scale > 0 AND race_duration_seconds > 0 AND countdown_seconds > 0`,
    ),
    check(
      "ck_editions_final",
      sql`status <> 'completed' OR (closed_at IS NOT NULL AND final_snapshot IS NOT NULL)`,
    ),
  ],
);
export const editionParticipants = pgTable(
  "edition_participants",
  {
    editionId: integer("edition_id").notNull(),
    participantId: integer("participant_id").notNull(),
    displayName: varchar("display_name", { length: 80 }).notNull(),
    nickname: varchar("nickname", { length: 40 }),
    character: jsonb("character").notNull().default({}),
    canRace: boolean("can_race").notNull().default(false),
    canBet: boolean("can_bet").notNull().default(false),
    initialRating: numeric("initial_rating", { precision: 20, scale: 12 }),
    currentRating: numeric("current_rating", { precision: 20, scale: 12 }),
    ratingSource: ratingSource("rating_source"),
    ratingSourceEditionId: integer("rating_source_edition_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "fk_edition_participants_edition_id",
      columns: [t.editionId],
      foreignColumns: [editions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_edition_participants_participant_id",
      columns: [t.participantId],
      foreignColumns: [participants.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_edition_participants_rating_source_edition_id_participant_id",
      columns: [t.ratingSourceEditionId, t.participantId],
      foreignColumns: [
        editionParticipants.editionId,
        editionParticipants.participantId,
      ],
    }).onDelete("restrict"),
    primaryKey({
      name: "pk_edition_participants",
      columns: [t.editionId, t.participantId],
    }),
    check(
      "ck_edition_participants_initial_rating",
      sql`initial_rating NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND initial_rating BETWEEN 100 AND 4000`,
    ),
    check(
      "ck_edition_participants_current_rating",
      sql`current_rating NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)`,
    ),
    index("ix_edition_participants_participant_id_edition_id").on(
      t.participantId,
      t.editionId,
    ),
  ],
);
export const matches = pgTable(
  "matches",
  {
    id: integer("id").generatedAlwaysAsIdentity().notNull(),
    editionId: integer("edition_id").notNull(),
    roundNumber: smallint("round_number").notNull(),
    bracketPosition: smallint("bracket_position").notNull(),
    executionOrder: smallint("execution_order").notNull(),
    participantAId: integer("participant_a_id"),
    participantBId: integer("participant_b_id"),
    nextMatchId: integer("next_match_id"),
    nextMatchSlot: smallint("next_match_slot"),
    status: matchStatus("status").notNull().default("scheduled"),
    ratingABefore: numeric("rating_a_before", { precision: 20, scale: 12 }),
    ratingBBefore: numeric("rating_b_before", { precision: 20, scale: 12 }),
    probabilityA: numeric("probability_a", { precision: 31, scale: 30 }),
    multiplierACents: numeric("multiplier_a_cents"),
    multiplierBCents: numeric("multiplier_b_cents"),
    profileASnapshot: jsonb("profile_a_snapshot"),
    profileBSnapshot: jsonb("profile_b_snapshot"),
    bettingOpenedAt: timestamp("betting_opened_at", { withTimezone: true }),
    bettingClosedAt: timestamp("betting_closed_at", { withTimezone: true }),
    provisionalWinnerId: integer("provisional_winner_id"),
    provisionalAttemptId: integer("provisional_attempt_id"),
    provisionalResultKind: resultKind("provisional_result_kind"),
    provisionalFinishMs: integer("provisional_finish_ms"),
    provisionalTimingMethod: varchar("provisional_timing_method", {
      length: 40,
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "fk_matches_edition_id",
      columns: [t.editionId],
      foreignColumns: [editions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_matches_edition_id_next_match_id",
      columns: [t.editionId, t.nextMatchId],
      foreignColumns: [matches.editionId, matches.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_matches_edition_id_id_provisional_attempt_id",
      columns: [t.editionId, t.id, t.provisionalAttemptId],
      foreignColumns: [
        raceAttempts.editionId,
        raceAttempts.matchId,
        raceAttempts.id,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_matches_edition_id_participant_a_id",
      columns: [t.editionId, t.participantAId],
      foreignColumns: [
        editionParticipants.editionId,
        editionParticipants.participantId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_matches_edition_id_participant_b_id",
      columns: [t.editionId, t.participantBId],
      foreignColumns: [
        editionParticipants.editionId,
        editionParticipants.participantId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_matches_edition_id_provisional_winner_id",
      columns: [t.editionId, t.provisionalWinnerId],
      foreignColumns: [
        editionParticipants.editionId,
        editionParticipants.participantId,
      ],
    }).onDelete("restrict"),
    primaryKey({ name: "pk_matches", columns: [t.id] }),
    check(
      "ck_matches_rating_a_before",
      sql`rating_a_before NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)`,
    ),
    check(
      "ck_matches_rating_b_before",
      sql`rating_b_before NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)`,
    ),
    check(
      "ck_matches_probability_a",
      sql`probability_a NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND probability_a > 0 AND probability_a < 1`,
    ),
    check(
      "ck_matches_multiplier_a_cents",
      sql`multiplier_a_cents NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND scale(multiplier_a_cents) = 0 AND multiplier_a_cents >= 100`,
    ),
    check(
      "ck_matches_multiplier_b_cents",
      sql`multiplier_b_cents NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND scale(multiplier_b_cents) = 0 AND multiplier_b_cents >= 100`,
    ),
    unique("uq_matches_edition_id_id").on(t.editionId, t.id),
    unique("uq_matches_edition_id_round_number_bracket_position").on(
      t.editionId,
      t.roundNumber,
      t.bracketPosition,
    ),
    unique("uq_matches_edition_id_round_number_execution_order").on(
      t.editionId,
      t.roundNumber,
      t.executionOrder,
    ),
    uniqueIndex("ux_matches_one_active")
      .on(t.editionId)
      .where(
        sql`status IN ('presented','betting_open','betting_closed','attempt_active','repeat','provisional','voided_pending_resolution')`,
      ),
    uniqueIndex("ux_matches_one_reversible")
      .on(t.editionId)
      .where(sql`status = 'settled'`),
    uniqueIndex("ux_matches_destination")
      .on(t.editionId, t.nextMatchId, t.nextMatchSlot)
      .where(sql`next_match_id IS NOT NULL`),
    check(
      "ck_matches_position",
      sql`round_number > 0 AND bracket_position > 0 AND execution_order > 0`,
    ),
    check("ck_matches_distinct", sql`participant_a_id <> participant_b_id`),
    check(
      "ck_matches_destination",
      sql`(next_match_id IS NULL AND next_match_slot IS NULL) OR (next_match_id IS NOT NULL AND next_match_slot IS NOT NULL AND next_match_slot IN (1,2) AND next_match_id <> id)`,
    ),
    check(
      "ck_matches_winner",
      sql`provisional_winner_id IS NULL OR ((participant_a_id IS NOT NULL AND provisional_winner_id = participant_a_id) OR (participant_b_id IS NOT NULL AND provisional_winner_id = participant_b_id))`,
    ),
    check(
      "ck_matches_timing",
      sql`(provisional_finish_ms IS NULL AND provisional_timing_method IS NULL) OR (provisional_finish_ms IS NOT NULL AND provisional_timing_method IS NOT NULL AND provisional_finish_ms BETWEEN 0 AND 120000)`,
    ),
    check(
      "ck_matches_opening",
      sql`betting_opened_at IS NULL OR (participant_a_id IS NOT NULL AND participant_b_id IS NOT NULL AND rating_a_before IS NOT NULL AND rating_b_before IS NOT NULL AND probability_a IS NOT NULL AND multiplier_a_cents IS NOT NULL AND multiplier_b_cents IS NOT NULL AND profile_a_snapshot IS NOT NULL AND profile_b_snapshot IS NOT NULL)`,
    ),
  ],
);
export const raceAttempts = pgTable(
  "race_attempts",
  {
    id: integer("id").generatedAlwaysAsIdentity().notNull(),
    editionId: integer("edition_id").notNull(),
    matchId: integer("match_id").notNull(),
    attemptNumber: integer("attempt_number").notNull(),
    status: attemptStatus("status").notNull().default("active"),
    countdownStartedAt: timestamp("countdown_started_at", {
      withTimezone: true,
    }).notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    deadlineAt: timestamp("deadline_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    terminationReason: text("termination_reason"),
    createdByAccountId: integer("created_by_account_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "fk_race_attempts_edition_id_match_id",
      columns: [t.editionId, t.matchId],
      foreignColumns: [matches.editionId, matches.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_race_attempts_created_by_account_id",
      columns: [t.createdByAccountId],
      foreignColumns: [accounts.id],
    }).onDelete("restrict"),
    primaryKey({ name: "pk_race_attempts", columns: [t.id] }),
    unique("uq_race_attempts_edition_id_match_id_attempt_number").on(
      t.editionId,
      t.matchId,
      t.attemptNumber,
    ),
    unique("uq_race_attempts_edition_id_match_id_id").on(
      t.editionId,
      t.matchId,
      t.id,
    ),
    uniqueIndex("ux_attempts_one_active")
      .on(t.matchId)
      .where(sql`status = 'active'`),
    check("ck_race_attempts_number", sql`attempt_number > 0`),
    check(
      "ck_race_attempts_time",
      sql`countdown_started_at < starts_at AND starts_at < deadline_at`,
    ),
    check(
      "ck_race_attempts_ended",
      sql`(status = 'active' AND ended_at IS NULL) OR (status <> 'active' AND ended_at IS NOT NULL)`,
    ),
  ],
);
export const wallets = pgTable(
  "wallets",
  {
    editionId: integer("edition_id").notNull(),
    participantId: integer("participant_id").notNull(),
    availableBalance: numeric("available_balance").notNull().default("0"),
    committedBalance: numeric("committed_balance").notNull().default("0"),
    initializedAt: timestamp("initialized_at", {
      withTimezone: true,
    }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "fk_wallets_edition_id_participant_id",
      columns: [t.editionId, t.participantId],
      foreignColumns: [
        editionParticipants.editionId,
        editionParticipants.participantId,
      ],
    }).onDelete("restrict"),
    primaryKey({ name: "pk_wallets", columns: [t.editionId, t.participantId] }),
    check(
      "ck_wallets_available_balance",
      sql`available_balance NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND scale(available_balance) = 0 AND available_balance >= 0`,
    ),
    check(
      "ck_wallets_committed_balance",
      sql`committed_balance NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND scale(committed_balance) = 0 AND committed_balance >= 0`,
    ),
  ],
);
export const bets = pgTable(
  "bets",
  {
    id: integer("id").generatedAlwaysAsIdentity().notNull(),
    editionId: integer("edition_id").notNull(),
    matchId: integer("match_id").notNull(),
    ownerId: integer("owner_id").notNull(),
    selectedParticipantId: integer("selected_participant_id").notNull(),
    actorAccountId: integer("actor_account_id").notNull(),
    origin: betOrigin("origin").notNull(),
    delegatedConsent: boolean("delegated_consent").notNull().default(false),
    amount: numeric("amount").notNull(),
    powerFactor: smallint("power_factor").notNull().default(1),
    status: betStatus("status").notNull().default("confirmed"),
    settlementRevisionId: integer("settlement_revision_id"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "fk_bets_edition_id_match_id",
      columns: [t.editionId, t.matchId],
      foreignColumns: [matches.editionId, matches.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_bets_edition_id_owner_id",
      columns: [t.editionId, t.ownerId],
      foreignColumns: [wallets.editionId, wallets.participantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_bets_actor_account_id",
      columns: [t.actorAccountId],
      foreignColumns: [accounts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_bets_edition_id_match_id_settlement_revision_id",
      columns: [t.editionId, t.matchId, t.settlementRevisionId],
      foreignColumns: [
        settlementRevisions.editionId,
        settlementRevisions.matchId,
        settlementRevisions.id,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_bets_edition_id_selected_participant_id",
      columns: [t.editionId, t.selectedParticipantId],
      foreignColumns: [
        editionParticipants.editionId,
        editionParticipants.participantId,
      ],
    }).onDelete("restrict"),
    primaryKey({ name: "pk_bets", columns: [t.id] }),
    check(
      "ck_bets_amount",
      sql`amount NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND scale(amount) = 0 AND amount > 0`,
    ),
    unique("uq_bets_edition_id_match_id_owner_id").on(
      t.editionId,
      t.matchId,
      t.ownerId,
    ),
    unique("uq_bets_edition_id_match_id_owner_id_id").on(
      t.editionId,
      t.matchId,
      t.ownerId,
      t.id,
    ),
    uniqueIndex("ux_bets_single_power_use")
      .on(t.editionId, t.ownerId, t.powerFactor)
      .where(sql`power_factor IN (2,3) AND status <> 'voided'`),
    check("ck_bets_power", sql`power_factor IN (1,2,3)`),
    check("ck_bets_consent", sql`origin <> 'delegated' OR delegated_consent`),
    check(
      "ck_bets_revision",
      sql`(status = 'confirmed' AND settlement_revision_id IS NULL) OR (status <> 'confirmed' AND settlement_revision_id IS NOT NULL)`,
    ),
  ],
);
export const walletTransactions = pgTable(
  "wallet_transactions",
  {
    id: integer("id").generatedAlwaysAsIdentity().notNull(),
    editionId: integer("edition_id").notNull(),
    participantId: integer("participant_id").notNull(),
    kind: walletTransactionKind("kind").notNull(),
    availableDelta: numeric("available_delta").notNull(),
    committedDelta: numeric("committed_delta").notNull(),
    matchId: integer("match_id"),
    betId: integer("bet_id"),
    settlementRevisionId: integer("settlement_revision_id"),
    compensatesTransactionId: integer("compensates_transaction_id"),
    operationId: uuid("operation_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "fk_wallet_transactions_edition_id_participant_id",
      columns: [t.editionId, t.participantId],
      foreignColumns: [wallets.editionId, wallets.participantId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_wallet_transactions_edition_id_match_id",
      columns: [t.editionId, t.matchId],
      foreignColumns: [matches.editionId, matches.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_wallet_transactions_edition_id_match_id_participant_id_bet_id",
      columns: [t.editionId, t.matchId, t.participantId, t.betId],
      foreignColumns: [bets.editionId, bets.matchId, bets.ownerId, bets.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_wallet_transactions_edition_id_match_id_settlement_revision_id",
      columns: [t.editionId, t.matchId, t.settlementRevisionId],
      foreignColumns: [
        settlementRevisions.editionId,
        settlementRevisions.matchId,
        settlementRevisions.id,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_wallet_transactions_edition_id_participant_id_compensates_transaction_id",
      columns: [t.editionId, t.participantId, t.compensatesTransactionId],
      foreignColumns: [
        walletTransactions.editionId,
        walletTransactions.participantId,
        walletTransactions.id,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_wallet_transactions_edition_id_operation_id",
      columns: [t.editionId, t.operationId],
      foreignColumns: [
        idempotencyRecords.editionId,
        idempotencyRecords.operationId,
      ],
    }).onDelete("restrict"),
    primaryKey({ name: "pk_wallet_transactions", columns: [t.id] }),
    check(
      "ck_wallet_transactions_available_delta",
      sql`available_delta NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND scale(available_delta) = 0`,
    ),
    check(
      "ck_wallet_transactions_committed_delta",
      sql`committed_delta NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND scale(committed_delta) = 0`,
    ),
    unique("uq_wallet_transactions_edition_id_participant_id_id").on(
      t.editionId,
      t.participantId,
      t.id,
    ),
    uniqueIndex("ux_ledger_initial")
      .on(t.editionId, t.participantId)
      .where(sql`kind = 'initial_credit'`),
    uniqueIndex("ux_ledger_reservation")
      .on(t.betId)
      .where(sql`kind = 'bet_reserved'`),
    uniqueIndex("ux_ledger_revision_bet")
      .on(t.settlementRevisionId, t.betId)
      .where(sql`settlement_revision_id IS NOT NULL`),
    uniqueIndex("ux_ledger_compensate_once")
      .on(t.compensatesTransactionId)
      .where(sql`compensates_transaction_id IS NOT NULL`),
    check(
      "ck_wallet_transactions_shape",
      sql`(kind = 'initial_credit' AND match_id IS NULL AND bet_id IS NULL AND settlement_revision_id IS NULL AND compensates_transaction_id IS NULL) OR (kind = 'bet_reserved' AND match_id IS NOT NULL AND bet_id IS NOT NULL AND settlement_revision_id IS NULL AND compensates_transaction_id IS NULL) OR (kind IN ('bet_won','bet_lost','bet_refunded') AND match_id IS NOT NULL AND bet_id IS NOT NULL AND settlement_revision_id IS NOT NULL AND compensates_transaction_id IS NULL) OR (kind = 'settlement_reversed' AND match_id IS NOT NULL AND bet_id IS NOT NULL AND settlement_revision_id IS NOT NULL AND compensates_transaction_id IS NOT NULL AND compensates_transaction_id <> id)`,
    ),
  ],
);
export const settlementRevisions = pgTable(
  "settlement_revisions",
  {
    id: integer("id").generatedAlwaysAsIdentity().notNull(),
    editionId: integer("edition_id").notNull(),
    matchId: integer("match_id").notNull(),
    revisionNumber: integer("revision_number").notNull(),
    kind: settlementKind("kind").notNull(),
    isEffective: boolean("is_effective").notNull(),
    winnerId: integer("winner_id"),
    attemptId: integer("attempt_id"),
    eloAAfter: numeric("elo_a_after", { precision: 20, scale: 12 }),
    eloBAfter: numeric("elo_b_after", { precision: 20, scale: 12 }),
    observedFinishMs: integer("observed_finish_ms"),
    timingMethod: varchar("timing_method", { length: 40 }),
    leaderboardBefore: jsonb("leaderboard_before").notNull(),
    leaderboardAfter: jsonb("leaderboard_after").notNull(),
    reversesRevisionId: integer("reverses_revision_id"),
    reason: text("reason"),
    operationId: uuid("operation_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "fk_settlement_revisions_edition_id_match_id",
      columns: [t.editionId, t.matchId],
      foreignColumns: [matches.editionId, matches.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_settlement_revisions_edition_id_match_id_attempt_id",
      columns: [t.editionId, t.matchId, t.attemptId],
      foreignColumns: [
        raceAttempts.editionId,
        raceAttempts.matchId,
        raceAttempts.id,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_settlement_revisions_edition_id_match_id_reverses_revision_id",
      columns: [t.editionId, t.matchId, t.reversesRevisionId],
      foreignColumns: [
        settlementRevisions.editionId,
        settlementRevisions.matchId,
        settlementRevisions.id,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_settlement_revisions_edition_id_operation_id",
      columns: [t.editionId, t.operationId],
      foreignColumns: [
        idempotencyRecords.editionId,
        idempotencyRecords.operationId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_settlement_revisions_edition_id_winner_id",
      columns: [t.editionId, t.winnerId],
      foreignColumns: [
        editionParticipants.editionId,
        editionParticipants.participantId,
      ],
    }).onDelete("restrict"),
    primaryKey({ name: "pk_settlement_revisions", columns: [t.id] }),
    check(
      "ck_settlement_revisions_elo_a_after",
      sql`elo_a_after NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)`,
    ),
    check(
      "ck_settlement_revisions_elo_b_after",
      sql`elo_b_after NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)`,
    ),
    unique("uq_settlement_revisions_edition_id_match_id_revision_number").on(
      t.editionId,
      t.matchId,
      t.revisionNumber,
    ),
    unique("uq_settlement_revisions_edition_id_match_id_id").on(
      t.editionId,
      t.matchId,
      t.id,
    ),
    unique("uq_settlement_revisions_operation_id").on(t.operationId),
    uniqueIndex("ux_settlement_effective_result")
      .on(t.matchId)
      .where(sql`is_effective AND kind IN ('physical','forfeit')`),
    uniqueIndex("ux_revision_reversed_once")
      .on(t.reversesRevisionId)
      .where(sql`reverses_revision_id IS NOT NULL`),
    check("ck_settlement_revisions_number", sql`revision_number > 0`),
    check(
      "ck_settlement_revisions_timing",
      sql`(observed_finish_ms IS NULL AND timing_method IS NULL) OR (observed_finish_ms IS NOT NULL AND timing_method IS NOT NULL AND observed_finish_ms BETWEEN 0 AND 120000)`,
    ),
    check(
      "ck_settlement_revisions_kind",
      sql`(kind = 'physical' AND winner_id IS NOT NULL AND attempt_id IS NOT NULL AND elo_a_after IS NOT NULL AND elo_b_after IS NOT NULL AND reverses_revision_id IS NULL) OR (kind = 'forfeit' AND winner_id IS NOT NULL AND elo_a_after IS NULL AND elo_b_after IS NULL AND reverses_revision_id IS NULL AND reason IS NOT NULL AND length(trim(reason)) > 0) OR (kind = 'void' AND winner_id IS NULL AND NOT is_effective AND elo_a_after IS NULL AND elo_b_after IS NULL AND reverses_revision_id IS NULL AND reason IS NOT NULL AND length(trim(reason)) > 0) OR (kind = 'reversal' AND winner_id IS NULL AND NOT is_effective AND elo_a_after IS NULL AND elo_b_after IS NULL AND reverses_revision_id IS NOT NULL AND reverses_revision_id <> id AND reason IS NOT NULL AND length(trim(reason)) > 0)`,
    ),
  ],
);
export const idempotencyRecords = pgTable(
  "idempotency_records",
  {
    operationId: uuid("operation_id").notNull(),
    actorAccountId: integer("actor_account_id").notNull(),
    editionId: integer("edition_id"),
    operationType: varchar("operation_type", { length: 80 }).notNull(),
    payloadFingerprint: bytea("payload_fingerprint").notNull(),
    responseStatus: smallint("response_status"),
    responseBody: jsonb("response_body"),
    resultingVersion: bigint("resulting_version", { mode: "bigint" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "fk_idempotency_records_actor_account_id",
      columns: [t.actorAccountId],
      foreignColumns: [accounts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_idempotency_records_edition_id",
      columns: [t.editionId],
      foreignColumns: [editions.id],
    }).onDelete("restrict"),
    primaryKey({ name: "pk_idempotency_records", columns: [t.operationId] }),
    check(
      "ck_idempotency_records_resulting_version",
      sql`resulting_version >= 0`,
    ),
    unique("uq_idempotency_records_edition_id_operation_id").on(
      t.editionId,
      t.operationId,
    ),
  ],
);
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: integer("id").generatedAlwaysAsIdentity().notNull(),
    editionId: integer("edition_id"),
    actorAccountId: integer("actor_account_id"),
    operationId: uuid("operation_id"),
    action: varchar("action", { length: 100 }).notNull(),
    targetType: varchar("target_type", { length: 60 }),
    targetId: integer("target_id"),
    reason: text("reason"),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "fk_audit_logs_edition_id",
      columns: [t.editionId],
      foreignColumns: [editions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_audit_logs_actor_account_id",
      columns: [t.actorAccountId],
      foreignColumns: [accounts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_audit_logs_operation_id",
      columns: [t.operationId],
      foreignColumns: [idempotencyRecords.operationId],
    }).onDelete("restrict"),
    primaryKey({ name: "pk_audit_logs", columns: [t.id] }),
    index("ix_audit_logs_edition_id_created_at_id").on(
      t.editionId,
      t.createdAt,
      t.id,
    ),
  ],
);
export const broadcastState = pgTable(
  "broadcast_state",
  {
    editionId: integer("edition_id").notNull(),
    scene: broadcastScene("scene").notNull().default("welcome"),
    presentationMode: varchar("presentation_mode", { length: 16 })
      .notNull()
      .default("automatic"),
    sceneVersion: bigint("scene_version", { mode: "bigint" })
      .notNull()
      .default(sql`0`),
    matchId: integer("match_id"),
    attemptId: integer("attempt_id"),
    settlementRevisionId: integer("settlement_revision_id"),
    featuredParticipantId: integer("featured_participant_id"),
    sceneStartedAt: timestamp("scene_started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t): PgTableExtraConfigValue[] => [
    foreignKey({
      name: "fk_broadcast_state_edition_id",
      columns: [t.editionId],
      foreignColumns: [editions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_broadcast_state_edition_id_match_id",
      columns: [t.editionId, t.matchId],
      foreignColumns: [matches.editionId, matches.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_broadcast_state_edition_id_match_id_attempt_id",
      columns: [t.editionId, t.matchId, t.attemptId],
      foreignColumns: [
        raceAttempts.editionId,
        raceAttempts.matchId,
        raceAttempts.id,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_broadcast_state_edition_id_match_id_settlement_revision_id",
      columns: [t.editionId, t.matchId, t.settlementRevisionId],
      foreignColumns: [
        settlementRevisions.editionId,
        settlementRevisions.matchId,
        settlementRevisions.id,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_broadcast_state_edition_id_featured_participant_id",
      columns: [t.editionId, t.featuredParticipantId],
      foreignColumns: [
        editionParticipants.editionId,
        editionParticipants.participantId,
      ],
    }).onDelete("restrict"),
    primaryKey({ name: "pk_broadcast_state", columns: [t.editionId] }),
    check("ck_broadcast_state_scene_version", sql`scene_version >= 0`),
    check(
      "ck_broadcast_state_presentation_mode",
      sql`presentation_mode IN ('automatic','manual')`,
    ),
    check(
      "ck_broadcast_state_scope",
      sql`(attempt_id IS NULL AND settlement_revision_id IS NULL) OR match_id IS NOT NULL`,
    ),
  ],
);

// Registry includes pending/unreferenced files so cleanup survives process failures.
export const participantPhotoFiles = pgTable(
  "participant_photo_files",
  {
    key: uuid("key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ name: "pk_participant_photo_files", columns: [table.key] }),
  ],
);

// Small, bounded soundtrack library; PostgreSQL owns both metadata and bytes.
export const broadcastTracks = pgTable(
  "broadcast_tracks",
  {
    id: uuid("id").notNull(),
    editionId: integer("edition_id").notNull(),
    uploadedBy: integer("uploaded_by").notNull(),
    title: varchar("title", { length: 160 }).notNull(),
    mimeType: varchar("mime_type", { length: 16 }).notNull(),
    content: bytea("content").notNull(),
    fingerprint: bytea("fingerprint").notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ name: "pk_broadcast_tracks", columns: [t.editionId, t.id] }),
    foreignKey({
      name: "fk_broadcast_tracks_edition",
      columns: [t.editionId],
      foreignColumns: [editions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_broadcast_tracks_actor",
      columns: [t.uploadedBy],
      foreignColumns: [accounts.id],
    }).onDelete("restrict"),
    check(
      "ck_broadcast_tracks_size",
      sql`(deleted_at IS NULL AND octet_length(content) BETWEEN 1 AND 20971520) OR (deleted_at IS NOT NULL AND octet_length(content) = 0)`,
    ),
    check(
      "ck_broadcast_tracks_mime",
      sql`mime_type IN ('audio/mpeg','audio/wav')`,
    ),
    check("ck_broadcast_tracks_title", sql`length(trim(title)) > 0`),
  ],
);

export const broadcastAudioPlayback = pgTable(
  "broadcast_audio_playback",
  {
    editionId: integer("edition_id").notNull(),
    trackId: uuid("track_id"),
    version: bigint("version", { mode: "bigint" }).notNull().default(sql`0`),
    playing: boolean("playing").notNull().default(false),
    volume: integer("volume").notNull().default(35),
    transportVersion: bigint("transport_version", { mode: "bigint" })
      .notNull()
      .default(sql`0`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ name: "pk_broadcast_audio_playback", columns: [t.editionId] }),
    foreignKey({
      name: "fk_broadcast_audio_playback_edition",
      columns: [t.editionId],
      foreignColumns: [editions.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_broadcast_audio_playback_track",
      columns: [t.editionId, t.trackId],
      foreignColumns: [broadcastTracks.editionId, broadcastTracks.id],
    }).onDelete("restrict"),
    check("ck_broadcast_audio_playback_version", sql`version >= 0`),
    check("ck_broadcast_audio_playback_volume", sql`volume BETWEEN 0 AND 100`),
    check(
      "ck_broadcast_audio_playback_transport_version",
      sql`transport_version BETWEEN 0 AND version`,
    ),
    check(
      "ck_broadcast_audio_playback_selection",
      sql`track_id IS NOT NULL OR NOT playing`,
    ),
  ],
);
