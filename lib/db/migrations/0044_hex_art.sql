CREATE TABLE "hex_art" (
	"h3_id" text NOT NULL,
	"version" integer NOT NULL,
	"city" text,
	"country" text,
	"png" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hex_art_h3_id_version_pk" PRIMARY KEY("h3_id","version")
);
