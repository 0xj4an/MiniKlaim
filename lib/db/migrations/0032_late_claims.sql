-- Late claims on ended runs (B034).
-- Reverse: ALTER TABLE "runs" DROP COLUMN "auto_closed_at"; ALTER TABLE "runs" DROP COLUMN "late_allowance"; ALTER TABLE "runs" DROP COLUMN "late_claims"; ALTER TABLE "runs" DROP COLUMN "late_after_close";
ALTER TABLE "runs" ADD COLUMN "auto_closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "late_allowance" integer;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "late_claims" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "late_after_close" integer DEFAULT 0 NOT NULL;