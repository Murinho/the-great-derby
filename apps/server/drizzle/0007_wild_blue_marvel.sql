CREATE TABLE "broadcast_audio_playback" (
	"edition_id" integer NOT NULL,
	"track_id" uuid,
	"version" bigint DEFAULT 0 NOT NULL,
	"playing" boolean DEFAULT false NOT NULL,
	"volume" integer DEFAULT 35 NOT NULL,
	"transport_version" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_broadcast_audio_playback" PRIMARY KEY("edition_id"),
	CONSTRAINT "ck_broadcast_audio_playback_version" CHECK (version >= 0),
	CONSTRAINT "ck_broadcast_audio_playback_volume" CHECK (volume BETWEEN 0 AND 100),
	CONSTRAINT "ck_broadcast_audio_playback_transport_version" CHECK (transport_version BETWEEN 0 AND version),
	CONSTRAINT "ck_broadcast_audio_playback_selection" CHECK (track_id IS NOT NULL OR NOT playing)
);
--> statement-breakpoint
ALTER TABLE "broadcast_audio_playback" ADD CONSTRAINT "fk_broadcast_audio_playback_edition" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcast_audio_playback" ADD CONSTRAINT "fk_broadcast_audio_playback_track" FOREIGN KEY ("edition_id","track_id") REFERENCES "public"."broadcast_tracks"("edition_id","id") ON DELETE restrict ON UPDATE no action;