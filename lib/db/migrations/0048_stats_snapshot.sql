CREATE TABLE "stats_snapshot" (
	"key" text PRIMARY KEY NOT NULL,
	"payload" jsonb NOT NULL,
	"built_at" timestamp with time zone NOT NULL
);
