CREATE TABLE "rcn_parcels" (
	"transaction_id" text NOT NULL,
	"parcel_id" text NOT NULL,
	"sold_at" timestamp with time zone NOT NULL,
	"transaction_type" text DEFAULT '' NOT NULL,
	"price" double precision NOT NULL,
	"share" text DEFAULT '' NOT NULL,
	"property_area_m2" real,
	"parcel_area_m2" real,
	"land_use" text,
	"zoning" text,
	"teryt" text,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rcn_parcels_transaction_id_parcel_id_pk" PRIMARY KEY("transaction_id","parcel_id")
);
--> statement-breakpoint
CREATE TABLE "rcn_sync" (
	"id" integer PRIMARY KEY NOT NULL,
	"area_key" text DEFAULT '' NOT NULL,
	"cursor" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "rcn_parcels_sold_at_idx" ON "rcn_parcels" USING btree ("sold_at");