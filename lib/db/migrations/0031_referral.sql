-- Referral attribution (B015).
-- Reverse: ALTER TABLE "players" DROP CONSTRAINT "players_referred_by_player_players_id_fk"; ALTER TABLE "players" DROP COLUMN "referred_by_player"; ALTER TABLE "players" DROP COLUMN "referred_at"; ALTER TABLE "players" DROP COLUMN "referred_src"; ALTER TABLE "players" DROP COLUMN "referred_clicked_at";
ALTER TABLE "players" ADD COLUMN "referred_by_player" uuid;--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "referred_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "referred_src" text;--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "referred_clicked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_referred_by_player_players_id_fk" FOREIGN KEY ("referred_by_player") REFERENCES "public"."players"("id") ON DELETE set null ON UPDATE no action;