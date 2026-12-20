CREATE TYPE "public"."workflow_run_status" AS ENUM('waiting', 'done', 'cancelled', 'failed');--> statement-breakpoint
CREATE TYPE "public"."workflow_trigger" AS ENUM('lead_created', 'stage_changed', 'visit_done', 'visit_no_show', 'booking_created');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'workflow';--> statement-breakpoint
CREATE TABLE "workflow_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"workflow_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"status" "workflow_run_status" DEFAULT 'waiting' NOT NULL,
	"step_index" integer DEFAULT 0 NOT NULL,
	"next_at" timestamp with time zone,
	"log" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"stop_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "workflow_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "workflows" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"trigger" "workflow_trigger" NOT NULL,
	"conditions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"stop_when_closed" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workflows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "workflow_runs_due_idx" ON "workflow_runs" USING btree ("tenant_id","status","next_at");--> statement-breakpoint
CREATE INDEX "workflow_runs_workflow_idx" ON "workflow_runs" USING btree ("tenant_id","workflow_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_runs_waiting_uq" ON "workflow_runs" USING btree ("workflow_id","lead_id") WHERE status = 'waiting';--> statement-breakpoint
CREATE INDEX "workflows_trigger_idx" ON "workflows" USING btree ("tenant_id","trigger","enabled");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "workflow_runs" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "workflows" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M16 security: FORCE RLS, tenant foreign keys, same-tenant references, invariants, grants.
ALTER TABLE "workflows" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflow_runs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
CREATE UNIQUE INDEX "workflows_tenant_id_uq" ON "workflows" ("tenant_id", "id");
--> statement-breakpoint
-- A run belongs to a workflow and a lead of the same firm, and goes with either of them.
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_workflow_same_tenant_fk" FOREIGN KEY ("tenant_id", "workflow_id") REFERENCES "workflows"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_lead_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
CREATE INDEX "workflow_runs_lead_idx" ON "workflow_runs" ("tenant_id", "lead_id");
--> statement-breakpoint
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_shape" CHECK (
  length("name") BETWEEN 1 AND 80
  AND jsonb_typeof("conditions") = 'object'
  AND jsonb_typeof("steps") = 'array'
  AND jsonb_array_length("steps") <= 10
);
--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_shape" CHECK (
  "step_index" >= 0 AND jsonb_typeof("log") = 'array'
  AND ("status" <> 'waiting' OR "next_at" IS NOT NULL)
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "workflows" TO homediza_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "workflow_runs" TO homediza_app;
