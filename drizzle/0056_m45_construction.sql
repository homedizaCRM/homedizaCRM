ALTER TYPE "public"."activity_kind" ADD VALUE IF NOT EXISTS 'demand';--> statement-breakpoint
CREATE TABLE "construction_stages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tower_id" uuid,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"planned_on" date,
	"completed_on" date,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "construction_stages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "construction_updates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tower_id" uuid,
	"stage_id" uuid,
	"title" text NOT NULL,
	"body" text,
	"posted_on" date NOT NULL,
	"shared_with_buyers" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "construction_updates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "demand_due_days" integer DEFAULT 15 NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_payments" ADD COLUMN "stage_id" uuid;--> statement-breakpoint
ALTER TABLE "booking_payments" ADD COLUMN "demanded_on" date;--> statement-breakpoint
ALTER TABLE "construction_stages" ADD CONSTRAINT "construction_stages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "construction_stages" ADD CONSTRAINT "construction_stages_tower_id_towers_id_fk" FOREIGN KEY ("tower_id") REFERENCES "public"."towers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "construction_updates" ADD CONSTRAINT "construction_updates_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "construction_updates" ADD CONSTRAINT "construction_updates_tower_id_towers_id_fk" FOREIGN KEY ("tower_id") REFERENCES "public"."towers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "construction_updates" ADD CONSTRAINT "construction_updates_stage_id_construction_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."construction_stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "construction_stages_project_idx" ON "construction_stages" USING btree ("tenant_id","project_id","position");--> statement-breakpoint
CREATE INDEX "construction_updates_project_idx" ON "construction_updates" USING btree ("tenant_id","project_id","posted_on");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "construction_stages" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "construction_updates" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- Hand-written (M45): FORCE RLS, tenant FKs, the installment's stage FK, value checks, grants.
ALTER TABLE "construction_stages" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "construction_updates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "construction_stages" ADD CONSTRAINT "construction_stages_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "construction_updates" ADD CONSTRAINT "construction_updates_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "booking_payments" ADD CONSTRAINT "booking_payments_stage_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."construction_stages"("id") ON DELETE set null;
--> statement-breakpoint
CREATE INDEX "booking_payments_stage_idx" ON "booking_payments" ("tenant_id", "stage_id") WHERE "stage_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "construction_stages" ADD CONSTRAINT "construction_stages_shape" CHECK (
  length("name") BETWEEN 1 AND 80 AND "position" >= 0
);
--> statement-breakpoint
ALTER TABLE "construction_updates" ADD CONSTRAINT "construction_updates_shape" CHECK (
  length("title") BETWEEN 1 AND 120 AND ("body" IS NULL OR length("body") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_demand_days" CHECK ("demand_due_days" BETWEEN 0 AND 90);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "construction_stages", "construction_updates" TO homediza_app;
