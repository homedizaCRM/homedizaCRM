ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'handover';--> statement-breakpoint
CREATE TABLE "handover_moves" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"handover_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"to_user_id" uuid NOT NULL,
	"task_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"visit_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"returned_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "handover_moves" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "handovers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"from_user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"split" text NOT NULL,
	"status" text NOT NULL,
	"return_at" timestamp with time zone,
	"returned_at" timestamp with time zone,
	"counts" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "handovers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "handover_moves" ADD CONSTRAINT "handover_moves_handover_id_handovers_id_fk" FOREIGN KEY ("handover_id") REFERENCES "public"."handovers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_moves" ADD CONSTRAINT "handover_moves_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "handover_moves_lead_uq" ON "handover_moves" USING btree ("handover_id","lead_id");--> statement-breakpoint
CREATE INDEX "handover_moves_lead_idx" ON "handover_moves" USING btree ("tenant_id","lead_id");--> statement-breakpoint
CREATE INDEX "handovers_tenant_created_idx" ON "handovers" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "handovers_due_idx" ON "handovers" USING btree ("tenant_id","status","return_at");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "handover_moves" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "handovers" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M34 hand-written: FORCE RLS, firm and member keys, shape, grants.
ALTER TABLE "handovers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "handover_moves" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "handovers" ADD CONSTRAINT "handovers_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "handover_moves" ADD CONSTRAINT "handover_moves_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "handovers" ADD CONSTRAINT "handovers_from_member_fk" FOREIGN KEY ("tenant_id", "from_user_id") REFERENCES "memberships"("tenant_id", "user_id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "handover_moves" ADD CONSTRAINT "handover_moves_to_member_fk" FOREIGN KEY ("tenant_id", "to_user_id") REFERENCES "memberships"("tenant_id", "user_id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "handovers" ADD CONSTRAINT "handovers_shape" CHECK (
  "kind" IN ('leaving', 'leave')
  AND "split" IN ('one', 'even', 'project')
  AND "status" IN ('active', 'returned', 'done')
  AND (("kind" = 'leave') = ("return_at" IS NOT NULL))
  AND ("kind" = 'leave' OR "status" = 'done')
  AND (("status" = 'returned') = ("returned_at" IS NOT NULL))
  AND jsonb_typeof("counts") = 'object'
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "handovers" TO homediza_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "handover_moves" TO homediza_app;
