-- Declared plane runs: aircraft snapshots and the proof per run (B006).
-- Reverse: DROP TABLE "flight_snapshots"; ALTER TABLE "runs" DROP COLUMN "flight_proof";
CREATE TABLE "flight_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL,
	"source" text NOT NULL,
	"aircraft" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "flight_proof" jsonb;--> statement-breakpoint
CREATE INDEX "flight_snapshots_run_at_idx" ON "flight_snapshots" USING btree ("run_id","at");