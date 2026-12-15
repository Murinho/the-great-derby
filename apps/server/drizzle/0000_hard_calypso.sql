CREATE TYPE "public"."account_role" AS ENUM('player', 'admin');--> statement-breakpoint
CREATE TYPE "public"."attempt_status" AS ENUM('active', 'cancelled_before_start', 'repeated', 'completed', 'abandoned');--> statement-breakpoint
CREATE TYPE "public"."bet_origin" AS ENUM('self', 'delegated');--> statement-breakpoint
CREATE TYPE "public"."bet_status" AS ENUM('confirmed', 'won', 'lost', 'voided');--> statement-breakpoint
CREATE TYPE "public"."broadcast_scene" AS ENUM('welcome', 'participant_intro', 'draw', 'bracket', 'versus', 'betting_open', 'betting_closed', 'countdown', 'racing', 'repeat', 'victory', 'upset', 'leaderboard', 'grand_final', 'race_champion', 'coin_champion', 'awards', 'closing', 'intermission', 'correction');--> statement-breakpoint
CREATE TYPE "public"."edition_status" AS ENUM('draft', 'prepared', 'in_progress', 'completed');--> statement-breakpoint
CREATE TYPE "public"."match_status" AS ENUM('scheduled', 'presented', 'betting_open', 'betting_closed', 'attempt_active', 'repeat', 'provisional', 'settled', 'locked', 'voided_pending_resolution');--> statement-breakpoint
CREATE TYPE "public"."rating_source" AS ENUM('new_default', 'historical_manual', 'carried_forward', 'custom');--> statement-breakpoint
CREATE TYPE "public"."result_kind" AS ENUM('physical', 'forfeit');--> statement-breakpoint
CREATE TYPE "public"."session_kind" AS ENUM('account', 'family_viewer');--> statement-breakpoint
CREATE TYPE "public"."settlement_kind" AS ENUM('physical', 'forfeit', 'void', 'reversal');--> statement-breakpoint
CREATE TYPE "public"."wallet_transaction_kind" AS ENUM('initial_credit', 'bet_reserved', 'bet_won', 'bet_lost', 'bet_refunded', 'settlement_reversed');--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" integer GENERATED ALWAYS AS IDENTITY (sequence name "accounts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"participant_id" integer,
	"access_code_digest" "bytea" NOT NULL,
	"pin_hash" text NOT NULL,
	"role" "account_role" DEFAULT 'player' NOT NULL,
	"credential_version" integer DEFAULT 1 NOT NULL,
	"failed_login_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"disabled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_accounts" PRIMARY KEY("id"),
	CONSTRAINT "uq_accounts_participant_id" UNIQUE("participant_id"),
	CONSTRAINT "uq_accounts_access_code_digest" UNIQUE("access_code_digest"),
	CONSTRAINT "ck_accounts_player" CHECK (role <> 'player' OR participant_id IS NOT NULL),
	CONSTRAINT "ck_accounts_counters" CHECK (credential_version > 0 AND failed_login_attempts >= 0)
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" integer GENERATED ALWAYS AS IDENTITY (sequence name "audit_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"edition_id" integer,
	"actor_account_id" integer,
	"operation_id" uuid,
	"action" varchar(100) NOT NULL,
	"target_type" varchar(60),
	"target_id" integer,
	"reason" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_audit_logs" PRIMARY KEY("id")
);
--> statement-breakpoint
CREATE TABLE "bets" (
	"id" integer GENERATED ALWAYS AS IDENTITY (sequence name "bets_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"edition_id" integer NOT NULL,
	"match_id" integer NOT NULL,
	"owner_id" integer NOT NULL,
	"selected_participant_id" integer NOT NULL,
	"actor_account_id" integer NOT NULL,
	"origin" "bet_origin" NOT NULL,
	"delegated_consent" boolean DEFAULT false NOT NULL,
	"amount" numeric NOT NULL,
	"power_factor" smallint DEFAULT 1 NOT NULL,
	"status" "bet_status" DEFAULT 'confirmed' NOT NULL,
	"settlement_revision_id" integer,
	"confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_bets" PRIMARY KEY("id"),
	CONSTRAINT "uq_bets_edition_id_match_id_owner_id" UNIQUE("edition_id","match_id","owner_id"),
	CONSTRAINT "uq_bets_edition_id_match_id_owner_id_id" UNIQUE("edition_id","match_id","owner_id","id"),
	CONSTRAINT "ck_bets_amount" CHECK (amount NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND scale(amount) = 0 AND amount > 0),
	CONSTRAINT "ck_bets_power" CHECK (power_factor IN (1,2,3)),
	CONSTRAINT "ck_bets_consent" CHECK (origin <> 'delegated' OR delegated_consent),
	CONSTRAINT "ck_bets_revision" CHECK ((status = 'confirmed' AND settlement_revision_id IS NULL) OR (status <> 'confirmed' AND settlement_revision_id IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "broadcast_state" (
	"edition_id" integer NOT NULL,
	"scene" "broadcast_scene" DEFAULT 'welcome' NOT NULL,
	"scene_version" bigint DEFAULT 0 NOT NULL,
	"match_id" integer,
	"attempt_id" integer,
	"settlement_revision_id" integer,
	"featured_participant_id" integer,
	"scene_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_broadcast_state" PRIMARY KEY("edition_id"),
	CONSTRAINT "ck_broadcast_state_scene_version" CHECK (scene_version >= 0),
	CONSTRAINT "ck_broadcast_state_scope" CHECK ((attempt_id IS NULL AND settlement_revision_id IS NULL) OR match_id IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "edition_participants" (
	"edition_id" integer NOT NULL,
	"participant_id" integer NOT NULL,
	"display_name" varchar(80) NOT NULL,
	"nickname" varchar(40),
	"character" jsonb NOT NULL,
	"can_race" boolean DEFAULT false NOT NULL,
	"can_bet" boolean DEFAULT false NOT NULL,
	"initial_rating" numeric(20, 12),
	"current_rating" numeric(20, 12),
	"rating_source" "rating_source",
	"rating_source_edition_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_edition_participants" PRIMARY KEY("edition_id","participant_id"),
	CONSTRAINT "ck_edition_participants_initial_rating" CHECK (initial_rating NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND initial_rating BETWEEN 100 AND 4000),
	CONSTRAINT "ck_edition_participants_current_rating" CHECK (current_rating NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric))
);
--> statement-breakpoint
CREATE TABLE "editions" (
	"id" integer GENERATED ALWAYS AS IDENTITY (sequence name "editions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"year" smallint NOT NULL,
	"title" varchar(120) NOT NULL,
	"status" "edition_status" DEFAULT 'draft' NOT NULL,
	"rules_version" varchar(40) NOT NULL,
	"initial_coins" integer DEFAULT 1000 NOT NULL,
	"elo_k" smallint DEFAULT 32 NOT NULL,
	"elo_scale" smallint DEFAULT 400 NOT NULL,
	"race_duration_seconds" smallint DEFAULT 120 NOT NULL,
	"countdown_seconds" smallint DEFAULT 3 NOT NULL,
	"state_version" bigint DEFAULT 0 NOT NULL,
	"bracket_confirmed_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"initial_leaderboard" jsonb,
	"final_snapshot" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_editions" PRIMARY KEY("id"),
	CONSTRAINT "uq_editions_year" UNIQUE("year"),
	CONSTRAINT "ck_editions_state_version" CHECK (state_version >= 0),
	CONSTRAINT "ck_editions_positive" CHECK (year > 0 AND initial_coins > 0 AND elo_k > 0 AND elo_scale > 0 AND race_duration_seconds > 0 AND countdown_seconds > 0),
	CONSTRAINT "ck_editions_final" CHECK (status <> 'completed' OR (closed_at IS NOT NULL AND final_snapshot IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "idempotency_records" (
	"operation_id" uuid NOT NULL,
	"actor_account_id" integer NOT NULL,
	"edition_id" integer,
	"operation_type" varchar(80) NOT NULL,
	"payload_fingerprint" "bytea" NOT NULL,
	"response_status" smallint,
	"response_body" jsonb,
	"resulting_version" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "pk_idempotency_records" PRIMARY KEY("operation_id"),
	CONSTRAINT "uq_idempotency_records_edition_id_operation_id" UNIQUE("edition_id","operation_id"),
	CONSTRAINT "ck_idempotency_records_resulting_version" CHECK (resulting_version >= 0)
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"id" integer GENERATED ALWAYS AS IDENTITY (sequence name "matches_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"edition_id" integer NOT NULL,
	"round_number" smallint NOT NULL,
	"bracket_position" smallint NOT NULL,
	"execution_order" smallint NOT NULL,
	"participant_a_id" integer,
	"participant_b_id" integer,
	"next_match_id" integer,
	"next_match_slot" smallint,
	"status" "match_status" DEFAULT 'scheduled' NOT NULL,
	"rating_a_before" numeric(20, 12),
	"rating_b_before" numeric(20, 12),
	"probability_a" numeric(31, 30),
	"multiplier_a_cents" numeric,
	"multiplier_b_cents" numeric,
	"profile_a_snapshot" jsonb,
	"profile_b_snapshot" jsonb,
	"betting_opened_at" timestamp with time zone,
	"betting_closed_at" timestamp with time zone,
	"provisional_winner_id" integer,
	"provisional_attempt_id" integer,
	"provisional_result_kind" "result_kind",
	"provisional_finish_ms" integer,
	"provisional_timing_method" varchar(40),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_matches" PRIMARY KEY("id"),
	CONSTRAINT "uq_matches_edition_id_id" UNIQUE("edition_id","id"),
	CONSTRAINT "uq_matches_edition_id_round_number_bracket_position" UNIQUE("edition_id","round_number","bracket_position"),
	CONSTRAINT "uq_matches_edition_id_round_number_execution_order" UNIQUE("edition_id","round_number","execution_order"),
	CONSTRAINT "ck_matches_rating_a_before" CHECK (rating_a_before NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)),
	CONSTRAINT "ck_matches_rating_b_before" CHECK (rating_b_before NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)),
	CONSTRAINT "ck_matches_probability_a" CHECK (probability_a NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND probability_a > 0 AND probability_a < 1),
	CONSTRAINT "ck_matches_multiplier_a_cents" CHECK (multiplier_a_cents NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND scale(multiplier_a_cents) = 0 AND multiplier_a_cents >= 100),
	CONSTRAINT "ck_matches_multiplier_b_cents" CHECK (multiplier_b_cents NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND scale(multiplier_b_cents) = 0 AND multiplier_b_cents >= 100),
	CONSTRAINT "ck_matches_position" CHECK (round_number > 0 AND bracket_position > 0 AND execution_order > 0),
	CONSTRAINT "ck_matches_distinct" CHECK (participant_a_id <> participant_b_id),
	CONSTRAINT "ck_matches_destination" CHECK ((next_match_id IS NULL AND next_match_slot IS NULL) OR (next_match_id IS NOT NULL AND next_match_slot IS NOT NULL AND next_match_slot IN (1,2) AND next_match_id <> id)),
	CONSTRAINT "ck_matches_winner" CHECK (provisional_winner_id IS NULL OR ((participant_a_id IS NOT NULL AND provisional_winner_id = participant_a_id) OR (participant_b_id IS NOT NULL AND provisional_winner_id = participant_b_id))),
	CONSTRAINT "ck_matches_timing" CHECK ((provisional_finish_ms IS NULL AND provisional_timing_method IS NULL) OR (provisional_finish_ms IS NOT NULL AND provisional_timing_method IS NOT NULL AND provisional_finish_ms BETWEEN 0 AND 120000)),
	CONSTRAINT "ck_matches_opening" CHECK (betting_opened_at IS NULL OR (participant_a_id IS NOT NULL AND participant_b_id IS NOT NULL AND rating_a_before IS NOT NULL AND rating_b_before IS NOT NULL AND probability_a IS NOT NULL AND multiplier_a_cents IS NOT NULL AND multiplier_b_cents IS NOT NULL AND profile_a_snapshot IS NOT NULL AND profile_b_snapshot IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "participants" (
	"id" integer GENERATED ALWAYS AS IDENTITY (sequence name "participants_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"default_display_name" varchar(80) NOT NULL,
	"default_nickname" varchar(40),
	"default_character" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_participants" PRIMARY KEY("id"),
	CONSTRAINT "ck_participants_name" CHECK (length(trim(default_display_name)) > 0)
);
--> statement-breakpoint
CREATE TABLE "race_attempts" (
	"id" integer GENERATED ALWAYS AS IDENTITY (sequence name "race_attempts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"edition_id" integer NOT NULL,
	"match_id" integer NOT NULL,
	"attempt_number" integer NOT NULL,
	"status" "attempt_status" DEFAULT 'active' NOT NULL,
	"countdown_started_at" timestamp with time zone NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"deadline_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"termination_reason" text,
	"created_by_account_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_race_attempts" PRIMARY KEY("id"),
	CONSTRAINT "uq_race_attempts_edition_id_match_id_attempt_number" UNIQUE("edition_id","match_id","attempt_number"),
	CONSTRAINT "uq_race_attempts_edition_id_match_id_id" UNIQUE("edition_id","match_id","id"),
	CONSTRAINT "ck_race_attempts_number" CHECK (attempt_number > 0),
	CONSTRAINT "ck_race_attempts_time" CHECK (countdown_started_at < starts_at AND starts_at < deadline_at),
	CONSTRAINT "ck_race_attempts_ended" CHECK ((status = 'active' AND ended_at IS NULL) OR (status <> 'active' AND ended_at IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" integer GENERATED ALWAYS AS IDENTITY (sequence name "sessions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"token_hash" "bytea" NOT NULL,
	"account_id" integer,
	"edition_id" integer,
	"kind" "session_kind" NOT NULL,
	"credential_version" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "pk_sessions" PRIMARY KEY("id"),
	CONSTRAINT "uq_sessions_token_hash" UNIQUE("token_hash"),
	CONSTRAINT "ck_sessions_kind" CHECK ((kind = 'account' AND account_id IS NOT NULL AND credential_version IS NOT NULL AND credential_version > 0) OR (kind = 'family_viewer' AND edition_id IS NOT NULL AND account_id IS NULL AND credential_version IS NULL)),
	CONSTRAINT "ck_sessions_expiry" CHECK (expires_at > created_at)
);
--> statement-breakpoint
CREATE TABLE "settlement_revisions" (
	"id" integer GENERATED ALWAYS AS IDENTITY (sequence name "settlement_revisions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"edition_id" integer NOT NULL,
	"match_id" integer NOT NULL,
	"revision_number" integer NOT NULL,
	"kind" "settlement_kind" NOT NULL,
	"is_effective" boolean NOT NULL,
	"winner_id" integer,
	"attempt_id" integer,
	"elo_a_after" numeric(20, 12),
	"elo_b_after" numeric(20, 12),
	"observed_finish_ms" integer,
	"timing_method" varchar(40),
	"leaderboard_before" jsonb NOT NULL,
	"leaderboard_after" jsonb NOT NULL,
	"reverses_revision_id" integer,
	"reason" text,
	"operation_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_settlement_revisions" PRIMARY KEY("id"),
	CONSTRAINT "uq_settlement_revisions_edition_id_match_id_revision_number" UNIQUE("edition_id","match_id","revision_number"),
	CONSTRAINT "uq_settlement_revisions_edition_id_match_id_id" UNIQUE("edition_id","match_id","id"),
	CONSTRAINT "uq_settlement_revisions_operation_id" UNIQUE("operation_id"),
	CONSTRAINT "ck_settlement_revisions_elo_a_after" CHECK (elo_a_after NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)),
	CONSTRAINT "ck_settlement_revisions_elo_b_after" CHECK (elo_b_after NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)),
	CONSTRAINT "ck_settlement_revisions_number" CHECK (revision_number > 0),
	CONSTRAINT "ck_settlement_revisions_timing" CHECK ((observed_finish_ms IS NULL AND timing_method IS NULL) OR (observed_finish_ms IS NOT NULL AND timing_method IS NOT NULL AND observed_finish_ms BETWEEN 0 AND 120000)),
	CONSTRAINT "ck_settlement_revisions_kind" CHECK ((kind = 'physical' AND winner_id IS NOT NULL AND attempt_id IS NOT NULL AND elo_a_after IS NOT NULL AND elo_b_after IS NOT NULL AND reverses_revision_id IS NULL) OR (kind = 'forfeit' AND winner_id IS NOT NULL AND elo_a_after IS NULL AND elo_b_after IS NULL AND reverses_revision_id IS NULL AND reason IS NOT NULL AND length(trim(reason)) > 0) OR (kind = 'void' AND winner_id IS NULL AND NOT is_effective AND elo_a_after IS NULL AND elo_b_after IS NULL AND reverses_revision_id IS NULL AND reason IS NOT NULL AND length(trim(reason)) > 0) OR (kind = 'reversal' AND winner_id IS NULL AND NOT is_effective AND elo_a_after IS NULL AND elo_b_after IS NULL AND reverses_revision_id IS NOT NULL AND reverses_revision_id <> id AND reason IS NOT NULL AND length(trim(reason)) > 0))
);
--> statement-breakpoint
CREATE TABLE "wallet_transactions" (
	"id" integer GENERATED ALWAYS AS IDENTITY (sequence name "wallet_transactions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"edition_id" integer NOT NULL,
	"participant_id" integer NOT NULL,
	"kind" "wallet_transaction_kind" NOT NULL,
	"available_delta" numeric NOT NULL,
	"committed_delta" numeric NOT NULL,
	"match_id" integer,
	"bet_id" integer,
	"settlement_revision_id" integer,
	"compensates_transaction_id" integer,
	"operation_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_wallet_transactions" PRIMARY KEY("id"),
	CONSTRAINT "uq_wallet_transactions_edition_id_participant_id_id" UNIQUE("edition_id","participant_id","id"),
	CONSTRAINT "ck_wallet_transactions_available_delta" CHECK (available_delta NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND scale(available_delta) = 0),
	CONSTRAINT "ck_wallet_transactions_committed_delta" CHECK (committed_delta NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND scale(committed_delta) = 0),
	CONSTRAINT "ck_wallet_transactions_shape" CHECK ((kind = 'initial_credit' AND match_id IS NULL AND bet_id IS NULL AND settlement_revision_id IS NULL AND compensates_transaction_id IS NULL) OR (kind = 'bet_reserved' AND match_id IS NOT NULL AND bet_id IS NOT NULL AND settlement_revision_id IS NULL AND compensates_transaction_id IS NULL) OR (kind IN ('bet_won','bet_lost','bet_refunded') AND match_id IS NOT NULL AND bet_id IS NOT NULL AND settlement_revision_id IS NOT NULL AND compensates_transaction_id IS NULL) OR (kind = 'settlement_reversed' AND match_id IS NOT NULL AND bet_id IS NOT NULL AND settlement_revision_id IS NOT NULL AND compensates_transaction_id IS NOT NULL AND compensates_transaction_id <> id))
);
--> statement-breakpoint
CREATE TABLE "wallets" (
	"edition_id" integer NOT NULL,
	"participant_id" integer NOT NULL,
	"available_balance" numeric DEFAULT '0' NOT NULL,
	"committed_balance" numeric DEFAULT '0' NOT NULL,
	"initialized_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_wallets" PRIMARY KEY("edition_id","participant_id"),
	CONSTRAINT "ck_wallets_available_balance" CHECK (available_balance NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND scale(available_balance) = 0 AND available_balance >= 0),
	CONSTRAINT "ck_wallets_committed_balance" CHECK (committed_balance NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric) AND scale(committed_balance) = 0 AND committed_balance >= 0)
);
--> statement-breakpoint
CREATE INDEX "ix_audit_logs_edition_id_created_at_id" ON "audit_logs" USING btree ("edition_id","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_bets_single_power_use" ON "bets" USING btree ("edition_id","owner_id","power_factor") WHERE power_factor IN (2,3) AND status <> 'voided';--> statement-breakpoint
CREATE INDEX "ix_edition_participants_participant_id_edition_id" ON "edition_participants" USING btree ("participant_id","edition_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_editions_one_running" ON "editions" USING btree ("status") WHERE status = 'in_progress';--> statement-breakpoint
CREATE UNIQUE INDEX "ux_matches_one_active" ON "matches" USING btree ("edition_id") WHERE status IN ('presented','betting_open','betting_closed','attempt_active','repeat','provisional','voided_pending_resolution');--> statement-breakpoint
CREATE UNIQUE INDEX "ux_matches_one_reversible" ON "matches" USING btree ("edition_id") WHERE status = 'settled';--> statement-breakpoint
CREATE UNIQUE INDEX "ux_matches_destination" ON "matches" USING btree ("edition_id","next_match_id","next_match_slot") WHERE next_match_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ux_attempts_one_active" ON "race_attempts" USING btree ("match_id") WHERE status = 'active';--> statement-breakpoint
CREATE INDEX "ix_sessions_account_id" ON "sessions" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "ix_sessions_expires_at" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_settlement_effective_result" ON "settlement_revisions" USING btree ("match_id") WHERE is_effective AND kind IN ('physical','forfeit');--> statement-breakpoint
CREATE UNIQUE INDEX "ux_revision_reversed_once" ON "settlement_revisions" USING btree ("reverses_revision_id") WHERE reverses_revision_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ux_ledger_initial" ON "wallet_transactions" USING btree ("edition_id","participant_id") WHERE kind = 'initial_credit';--> statement-breakpoint
CREATE UNIQUE INDEX "ux_ledger_reservation" ON "wallet_transactions" USING btree ("bet_id") WHERE kind = 'bet_reserved';--> statement-breakpoint
CREATE UNIQUE INDEX "ux_ledger_revision_bet" ON "wallet_transactions" USING btree ("settlement_revision_id","bet_id") WHERE settlement_revision_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ux_ledger_compensate_once" ON "wallet_transactions" USING btree ("compensates_transaction_id") WHERE compensates_transaction_id IS NOT NULL;