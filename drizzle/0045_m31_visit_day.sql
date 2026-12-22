ALTER TYPE "public"."notification_kind" ADD VALUE 'visit_rated';--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "stage" text;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "arrived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "checkin_distance_m" integer;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "checkin_accuracy_m" integer;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "checkin_no_location" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "liked" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "concerns" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "next_step" text;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "buyer_rating" smallint;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "buyer_comment" text;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "buyer_rated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "rating_token_hash" text;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "rating_token_enc" text;--> statement-breakpoint
ALTER TABLE "site_visits" ADD COLUMN "rating_expires_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "site_visits_rating_token_uq" ON "site_visits" USING btree ("tenant_id","rating_token_hash") WHERE rating_token_hash IS NOT NULL;--> statement-breakpoint
-- M31 invariants. A live stage only on an open visit (status compared as text); check-in data only
-- once arrived; chips and next step from fixed lists; a buyer rating 1-5 with its time.
ALTER TABLE "site_visits" ADD CONSTRAINT "site_visits_day_shape" CHECK (
  ("stage" IS NULL OR ("stage" IN ('on_the_way', 'at_site') AND "status"::text IN ('scheduled', 'confirmed')))
  AND ("stage" IS DISTINCT FROM 'at_site' OR "arrived_at" IS NOT NULL)
  AND ("checkin_distance_m" IS NULL OR ("checkin_distance_m" >= 0 AND "arrived_at" IS NOT NULL))
  AND ("checkin_accuracy_m" IS NULL OR "checkin_accuracy_m" >= 0)
  AND "liked" <@ ARRAY['location', 'price', 'layout', 'amenities', 'view', 'builder']::text[]
  AND "concerns" <@ ARRAY['price', 'location', 'size', 'possession', 'loan', 'family']::text[]
  AND ("next_step" IS NULL OR "next_step" IN ('book', 'second_visit', 'family_visit', 'think', 'not_interested'))
  AND ("buyer_rating" IS NULL OR ("buyer_rating" BETWEEN 1 AND 5 AND "buyer_rated_at" IS NOT NULL))
  AND ("buyer_comment" IS NULL OR char_length("buyer_comment") <= 500)
  AND (("rating_token_hash" IS NULL) = ("rating_token_enc" IS NULL))
);
