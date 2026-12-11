CREATE TABLE "rcn_sales" (
	"id" text PRIMARY KEY NOT NULL,
	"sold_at" timestamp with time zone NOT NULL,
	"price" double precision NOT NULL,
	"area_m2" real NOT NULL,
	"ppm2" real NOT NULL,
	"bucket" text NOT NULL,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL,
	"parcels" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "deal_hints" jsonb;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "deal_hash" text;