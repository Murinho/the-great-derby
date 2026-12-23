CREATE TABLE "broadcast_tracks" (
	"id" uuid NOT NULL,
	"edition_id" integer NOT NULL,
	"uploaded_by" integer NOT NULL,
	"title" varchar(160) NOT NULL,
	"mime_type" varchar(16) NOT NULL,
	"content" "bytea" NOT NULL,
	"fingerprint" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_broadcast_tracks" PRIMARY KEY("edition_id","id"),
	CONSTRAINT "ck_broadcast_tracks_size" CHECK (octet_length(content) BETWEEN 1 AND 20971520),
	CONSTRAINT "ck_broadcast_tracks_mime" CHECK (mime_type IN ('audio/mpeg','audio/wav')),
	CONSTRAINT "ck_broadcast_tracks_title" CHECK (length(trim(title)) > 0)
);
--> statement-breakpoint
ALTER TABLE "broadcast_tracks" ADD CONSTRAINT "fk_broadcast_tracks_edition" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcast_tracks" ADD CONSTRAINT "fk_broadcast_tracks_actor" FOREIGN KEY ("uploaded_by") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;