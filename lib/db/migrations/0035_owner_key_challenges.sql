-- Owner key re-key by onchain proof (B063b): one-time challenges a wallet answers with a 0-value tx.
-- Reverse: DROP TABLE owner_key_challenges;
CREATE TABLE "owner_key_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address" text NOT NULL,
	"chain_id" integer NOT NULL,
	"secret_hash" text NOT NULL,
	"ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"tx_hash" text,
	"had_key" boolean
);
--> statement-breakpoint
CREATE INDEX "owner_key_challenges_address_idx" ON "owner_key_challenges" USING btree ("address","created_at");--> statement-breakpoint
CREATE INDEX "owner_key_challenges_ip_idx" ON "owner_key_challenges" USING btree ("ip","created_at");