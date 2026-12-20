CREATE TYPE "public"."mandate_kind" AS ENUM('exclusive', 'non_exclusive');--> statement-breakpoint
CREATE TABLE "mandates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"developer_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" "mandate_kind" DEFAULT 'non_exclusive' NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"target_units" integer,
	"target_value_paise" bigint,
	"commission_slabs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"ending_nudged_at" timestamp with time zone,
	"ended_nudged_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mandates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "units" ADD COLUMN "mandate_id" uuid;--> statement-breakpoint
CREATE INDEX "mandates_project_idx" ON "mandates" USING btree ("tenant_id","project_id","starts_on");--> statement-breakpoint
CREATE INDEX "mandates_end_idx" ON "mandates" USING btree ("tenant_id","ends_on");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "mandates" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M15 security: FORCE RLS, tenant foreign key, same-tenant references, invariants, grants.
ALTER TABLE "mandates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "mandates" ADD CONSTRAINT "mandates_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
CREATE UNIQUE INDEX "mandates_tenant_id_uq" ON "mandates" ("tenant_id", "id");
--> statement-breakpoint
-- A mandate names a developer and project of the same firm; neither can be deleted under it.
ALTER TABLE "mandates" ADD CONSTRAINT "mandates_developer_same_tenant_fk" FOREIGN KEY ("tenant_id", "developer_id") REFERENCES "developers"("tenant_id", "id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "mandates" ADD CONSTRAINT "mandates_project_same_tenant_fk" FOREIGN KEY ("tenant_id", "project_id") REFERENCES "projects"("tenant_id", "id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "mandates" ADD CONSTRAINT "mandates_terms" CHECK (
  "ends_on" >= "starts_on"
  AND ("target_units" IS NULL OR "target_units" BETWEEN 1 AND 100000)
  AND ("target_value_paise" IS NULL OR "target_value_paise" > 0)
  AND jsonb_typeof("commission_slabs") = 'array'
);
--> statement-breakpoint
-- A unit in a mandate's block belongs to the same firm; deleting the mandate frees the block.
ALTER TABLE "units" ADD CONSTRAINT "units_mandate_same_tenant_fk" FOREIGN KEY ("tenant_id", "mandate_id") REFERENCES "mandates"("tenant_id", "id") ON DELETE SET NULL ("mandate_id");
--> statement-breakpoint
CREATE INDEX "units_mandate_idx" ON "units" ("tenant_id", "mandate_id") WHERE "mandate_id" IS NOT NULL;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "mandates" TO homediza_app;
