ALTER TYPE "public"."activity_kind" ADD VALUE IF NOT EXISTS 'possession';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'possession_due';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'snag_reported';--> statement-breakpoint
CREATE TABLE "possessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"offer_on" date,
	"inspection_on" date,
	"checklist" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"handed_over_on" date,
	"keys_count" integer,
	"handed_over_by" uuid,
	"notes" text,
	"reminded30_on" date,
	"reminded7_on" date,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "possessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "snag_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"room" text NOT NULL,
	"description" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"source" text NOT NULL,
	"reported_by" uuid,
	"fixed_on" date,
	"fixed_by" uuid,
	"accepted_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "snag_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "possessions" ADD CONSTRAINT "possessions_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snag_items" ADD CONSTRAINT "snag_items_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "possessions_booking_idx" ON "possessions" USING btree ("tenant_id","booking_id");--> statement-breakpoint
CREATE INDEX "snag_items_booking_idx" ON "snag_items" USING btree ("tenant_id","booking_id","created_at");--> statement-breakpoint
CREATE INDEX "snag_items_status_idx" ON "snag_items" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "possessions" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "snag_items" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M42 hand-written: FORCE RLS, firm keys, shapes, grants.
ALTER TABLE "possessions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "snag_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "possessions" ADD CONSTRAINT "possessions_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "snag_items" ADD CONSTRAINT "snag_items_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "possessions" ADD CONSTRAINT "possessions_shape" CHECK (
  jsonb_typeof("checklist") = 'object'
  AND ("keys_count" IS NULL OR "keys_count" BETWEEN 0 AND 50)
  AND ("handed_over_on" IS NULL) = ("handed_over_by" IS NULL)
  AND ("notes" IS NULL OR length("notes") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "snag_items" ADD CONSTRAINT "snag_items_shape" CHECK (
  "status" IN ('open', 'fixed', 'accepted')
  AND "source" IN ('staff', 'buyer')
  AND "room" IN ('living', 'kitchen', 'bedroom', 'bathroom', 'balcony', 'doors_windows', 'electrical', 'plumbing', 'common_area', 'other')
  AND length("description") BETWEEN 3 AND 500
  AND (("status" = 'open') = ("fixed_on" IS NULL))
  AND (("status" = 'accepted') = ("accepted_on" IS NOT NULL))
  AND (("source" = 'buyer') = ("reported_by" IS NULL))
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "possessions", "snag_items" TO homediza_app;
