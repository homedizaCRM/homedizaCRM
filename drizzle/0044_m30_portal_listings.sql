CREATE TABLE "listing_feeds" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"portal" text NOT NULL,
	"name" text NOT NULL,
	"kinds" text[] NOT NULL,
	"token_hash" text NOT NULL,
	"token_enc" text NOT NULL,
	"contact_name" text NOT NULL,
	"contact_phone_enc" text NOT NULL,
	"revoked_at" timestamp with time zone,
	"fetch_count" integer DEFAULT 0 NOT NULL,
	"last_fetched_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "listing_feeds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "listing_photos" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"storage_key" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "listing_photos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "portal_listings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"headline" text NOT NULL,
	"description" text,
	"show_price" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"first_live_at" timestamp with time zone,
	"status_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "portal_listings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "listing_photos" ADD CONSTRAINT "listing_photos_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_listings" ADD CONSTRAINT "portal_listings_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "listing_feeds_token_uq" ON "listing_feeds" USING btree ("tenant_id","token_hash");--> statement-breakpoint
CREATE INDEX "listing_photos_unit_idx" ON "listing_photos" USING btree ("tenant_id","unit_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "portal_listings_unit_uq" ON "portal_listings" USING btree ("tenant_id","unit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "portal_listings_ref_uq" ON "portal_listings" USING btree ("tenant_id","ref");--> statement-breakpoint
CREATE INDEX "portal_listings_status_idx" ON "portal_listings" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "listing_feeds" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "listing_photos" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "portal_listings" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M30 security: FORCE RLS, tenant foreign keys, same-tenant references, invariants, grants.
ALTER TABLE "portal_listings" FORCE ROW LEVEL SECURITY;
ALTER TABLE "listing_photos" FORCE ROW LEVEL SECURITY;
ALTER TABLE "listing_feeds" FORCE ROW LEVEL SECURITY;
ALTER TABLE "portal_listings" ADD CONSTRAINT "portal_listings_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
ALTER TABLE "listing_photos" ADD CONSTRAINT "listing_photos_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
ALTER TABLE "listing_feeds" ADD CONSTRAINT "listing_feeds_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
ALTER TABLE "portal_listings" ADD CONSTRAINT "portal_listings_unit_same_tenant_fk" FOREIGN KEY ("tenant_id", "unit_id") REFERENCES "units"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "listing_photos" ADD CONSTRAINT "listing_photos_unit_same_tenant_fk" FOREIGN KEY ("tenant_id", "unit_id") REFERENCES "units"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "portal_listings" ADD CONSTRAINT "portal_listings_shape" CHECK (
  "status" IN ('draft', 'live', 'paused')
  AND "ref" ~ '^HZ-[0-9]{4,7}$'
  AND char_length("headline") BETWEEN 1 AND 80
  AND ("description" IS NULL OR char_length("description") <= 2000)
  AND ("status" = 'draft' OR "first_live_at" IS NOT NULL)
);
ALTER TABLE "listing_photos" ADD CONSTRAINT "listing_photos_shape" CHECK (
  "content_type" IN ('image/jpeg', 'image/png', 'image/webp')
  AND "size_bytes" > 0
  AND "position" >= 0
);
ALTER TABLE "listing_feeds" ADD CONSTRAINT "listing_feeds_shape" CHECK (
  "portal" IN ('99acres', 'magicbricks', 'housing', 'nobroker', 'other')
  AND cardinality("kinds") BETWEEN 1 AND 2
  AND "kinds" <@ ARRAY['resale', 'rental']::text[]
  AND char_length("name") BETWEEN 1 AND 80
  AND "fetch_count" >= 0
);
GRANT SELECT, INSERT, UPDATE, DELETE ON "portal_listings", "listing_photos", "listing_feeds" TO homediza_app;
