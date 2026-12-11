ALTER TABLE "properties" ADD COLUMN "deal_score" real;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "deal" jsonb;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "deal_alerted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "properties" ADD COLUMN "deal_alerted_price" integer;--> statement-breakpoint
CREATE INDEX "properties_deal_score_idx" ON "properties" USING btree ("deal_score") WHERE "properties"."deal_score" IS NOT NULL;