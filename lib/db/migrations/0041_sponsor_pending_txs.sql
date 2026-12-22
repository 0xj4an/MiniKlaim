-- B082: relayer txs sent for a run's blocks with no settled outcome yet. New table only.
-- Reverse: DROP TABLE sponsor_pending_txs;
CREATE TABLE "sponsor_pending_txs" (
	"tx_hash" text PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"user_address" text NOT NULL,
	"chain_key" text NOT NULL,
	"h3_ids" text[] NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "sponsor_pending_txs_run_idx" ON "sponsor_pending_txs" USING btree ("run_id");