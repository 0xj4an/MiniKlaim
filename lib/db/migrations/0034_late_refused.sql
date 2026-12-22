-- Late blocks refused as crossed outside the run, per run (B061).
-- Reverse: ALTER TABLE "runs" DROP COLUMN "late_refused";
ALTER TABLE "runs" ADD COLUMN "late_refused" integer DEFAULT 0 NOT NULL;