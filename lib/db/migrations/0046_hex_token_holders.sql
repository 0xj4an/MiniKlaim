CREATE TABLE "hex_token_holders" (
	"h3_id" text PRIMARY KEY NOT NULL,
	"holder" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "hex_token_holders_holder_idx" ON "hex_token_holders" USING btree ("holder");