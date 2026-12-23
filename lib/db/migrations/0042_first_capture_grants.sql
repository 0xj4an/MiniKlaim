CREATE TABLE "first_capture_grants" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"user_address" text NOT NULL,
	"player_key" text NOT NULL,
	"h3_id" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "first_capture_grants_player_key_unique" UNIQUE("player_key")
);
--> statement-breakpoint
CREATE INDEX "first_capture_grants_h3_idx" ON "first_capture_grants" USING btree ("h3_id","created_at");