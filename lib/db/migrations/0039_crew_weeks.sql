-- Crew v1 (B016): frozen weekly crew scores for the board and T&S review, plus an index to find a recruiter's crew.
-- Reverse: DROP TABLE crew_weekly; DROP TABLE crew_weeks; DROP INDEX players_referred_by_idx;
CREATE TABLE "crew_weekly" (
	"week_start" date NOT NULL,
	"recruiter_player" uuid NOT NULL,
	"score" integer NOT NULL,
	"size" integer NOT NULL,
	"counted" integer NOT NULL,
	"held" boolean DEFAULT false NOT NULL,
	"hold_reasons" text[] DEFAULT '{}'::text[] NOT NULL,
	CONSTRAINT "crew_weekly_week_start_recruiter_player_pk" PRIMARY KEY("week_start","recruiter_player")
);
--> statement-breakpoint
CREATE TABLE "crew_weeks" (
	"week_start" date PRIMARY KEY NOT NULL,
	"built_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "crew_weekly" ADD CONSTRAINT "crew_weekly_week_start_crew_weeks_week_start_fk" FOREIGN KEY ("week_start") REFERENCES "public"."crew_weeks"("week_start") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crew_weekly" ADD CONSTRAINT "crew_weekly_recruiter_player_players_id_fk" FOREIGN KEY ("recruiter_player") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crew_weekly_week_score_idx" ON "crew_weekly" USING btree ("week_start","score");--> statement-breakpoint
CREATE INDEX "players_referred_by_idx" ON "players" USING btree ("referred_by_player");