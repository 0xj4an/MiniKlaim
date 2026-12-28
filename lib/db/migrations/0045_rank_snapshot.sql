CREATE TABLE "rank_snapshot" (
	"group_key" text PRIMARY KEY NOT NULL,
	"hex_count" integer NOT NULL,
	"built_at" timestamp with time zone NOT NULL
);
