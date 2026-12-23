ALTER TYPE "public"."activity_kind" ADD VALUE IF NOT EXISTS 'eoi';--> statement-breakpoint
CREATE TABLE "eois" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"queue_no" integer NOT NULL,
	"token_paise" bigint NOT NULL,
	"paid_on" date NOT NULL,
	"mode" "payment_mode" NOT NULL,
	"reference" text,
	"bhk" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"tower_id" uuid,
	"floor_band" text DEFAULT 'any' NOT NULL,
	"budget_max_paise" bigint,
	"notes" text,
	"status" text DEFAULT 'active' NOT NULL,
	"booking_id" uuid,
	"converted_on" date,
	"refunded_on" date,
	"refund_paise" bigint,
	"refund_reference" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "eois" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "eoi_open" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "eoi_token_paise" bigint;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "launch_on" date;--> statement-breakpoint
ALTER TABLE "eois" ADD CONSTRAINT "eois_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eois" ADD CONSTRAINT "eois_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eois" ADD CONSTRAINT "eois_tower_id_towers_id_fk" FOREIGN KEY ("tower_id") REFERENCES "public"."towers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eois" ADD CONSTRAINT "eois_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "eois_queue_uq" ON "eois" USING btree ("tenant_id","project_id","queue_no");--> statement-breakpoint
CREATE UNIQUE INDEX "eois_active_lead_uq" ON "eois" USING btree ("tenant_id","project_id","lead_id") WHERE status = 'active';--> statement-breakpoint
CREATE INDEX "eois_lead_idx" ON "eois" USING btree ("tenant_id","lead_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "eois" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M43 hand-written: FORCE RLS, firm key, shapes, grants.
ALTER TABLE "eois" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "eois" ADD CONSTRAINT "eois_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "eois" ADD CONSTRAINT "eois_shape" CHECK (
  "status" IN ('active', 'converted', 'refunded')
  AND "floor_band" IN ('any', 'low', 'mid', 'high')
  AND "queue_no" > 0
  AND "token_paise" BETWEEN 100000 AND 10000000000
  AND ("budget_max_paise" IS NULL OR "budget_max_paise" > 0)
  AND cardinality("bhk") <= 6
  AND ("reference" IS NULL OR length("reference") <= 40)
  AND ("refund_reference" IS NULL OR length("refund_reference") <= 40)
  AND ("notes" IS NULL OR length("notes") <= 1000)
  AND (("status" = 'converted') = ("converted_on" IS NOT NULL))
  AND (("status" = 'refunded') = ("refunded_on" IS NOT NULL))
  AND (("refunded_on" IS NULL) = ("refund_paise" IS NULL))
  AND ("refund_paise" IS NULL OR "refund_paise" BETWEEN 0 AND "token_paise")
);
--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_eoi_token" CHECK (
  "eoi_token_paise" IS NULL OR "eoi_token_paise" BETWEEN 100000 AND 10000000000
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "eois" TO homediza_app;
