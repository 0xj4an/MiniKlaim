-- Weekly leagues (B066): weeks, groups of about 30, and members with their volume, final rank and score.
-- Reverse: DROP TABLE league_members; DROP TABLE league_groups; DROP TABLE league_weeks;
CREATE TABLE "league_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"week_start" date NOT NULL,
	"level" text NOT NULL,
	"level_rank" integer NOT NULL,
	"idx" integer NOT NULL,
	"position" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "league_members" (
	"week_start" date NOT NULL,
	"member_key" text NOT NULL,
	"group_id" uuid NOT NULL,
	"volume" integer,
	"promoted_from" text,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"final_rank" integer,
	"score" integer,
	"days_played" integer,
	"reached_at" timestamp with time zone,
	"badge_held" boolean DEFAULT false NOT NULL,
	CONSTRAINT "league_members_week_start_member_key_pk" PRIMARY KEY("week_start","member_key")
);
--> statement-breakpoint
CREATE TABLE "league_weeks" (
	"week_start" date PRIMARY KEY NOT NULL,
	"built_at" timestamp with time zone DEFAULT now() NOT NULL,
	"single_league" boolean DEFAULT false NOT NULL,
	"closed_at" timestamp with time zone,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "league_groups" ADD CONSTRAINT "league_groups_week_start_league_weeks_week_start_fk" FOREIGN KEY ("week_start") REFERENCES "public"."league_weeks"("week_start") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_members" ADD CONSTRAINT "league_members_week_start_league_weeks_week_start_fk" FOREIGN KEY ("week_start") REFERENCES "public"."league_weeks"("week_start") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "league_members" ADD CONSTRAINT "league_members_group_id_league_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."league_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "league_groups_week_level_idx" ON "league_groups" USING btree ("week_start","level","idx");--> statement-breakpoint
CREATE INDEX "league_members_group_idx" ON "league_members" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "league_members_key_idx" ON "league_members" USING btree ("member_key");