-- Fee of each sponsored tx, for the daily CELO ceiling on claim gas (B021).
-- Reverse: DROP INDEX IF EXISTS "sponsored_mints_created_idx"; ALTER TABLE "sponsored_mints" DROP COLUMN "fee_wei";
ALTER TABLE "sponsored_mints" ADD COLUMN "fee_wei" numeric(78, 0);--> statement-breakpoint
CREATE INDEX "sponsored_mints_created_idx" ON "sponsored_mints" USING btree ("created_at");
