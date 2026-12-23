CREATE TABLE "participant_photo_files" (
	"key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_participant_photo_files" PRIMARY KEY("key")
);
--> statement-breakpoint
ALTER TABLE "edition_participants" ALTER COLUMN "character" SET DEFAULT '{}'::jsonb;--> statement-breakpoint
ALTER TABLE "participants" ALTER COLUMN "default_character" SET DEFAULT '{}'::jsonb;--> statement-breakpoint
ALTER TABLE "participants" ADD COLUMN "photo_key" uuid;