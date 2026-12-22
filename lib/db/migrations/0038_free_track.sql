-- B060 free weekly track (lib/freeTrack). New tables only. Ships before crew (B016, 0039), Engineering Lead 2026-12-22.
-- Reverse: DROP TABLE "free_track_completions"; DROP TABLE "free_track_weeks";
CREATE TABLE "free_track_completions" (
	"challenge_id" text NOT NULL,
	"player_key" text NOT NULL,
	"wallets" text[] NOT NULL,
	"excluded" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "free_track_completions_challenge_id_player_key_pk" PRIMARY KEY("challenge_id","player_key")
);
--> statement-breakpoint
CREATE TABLE "free_track_weeks" (
	"challenge_id" text PRIMARY KEY NOT NULL,
	"built_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completers" integer NOT NULL,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "free_track_completions" ADD CONSTRAINT "free_track_completions_challenge_id_free_track_weeks_challenge_id_fk" FOREIGN KEY ("challenge_id") REFERENCES "public"."free_track_weeks"("challenge_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "free_track_weeks" ADD CONSTRAINT "free_track_weeks_challenge_id_challenges_id_fk" FOREIGN KEY ("challenge_id") REFERENCES "public"."challenges"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "free_track_completions_player_idx" ON "free_track_completions" USING btree ("player_key");