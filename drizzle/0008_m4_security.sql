-- M4 security: FORCE RLS, tenant foreign keys, same-tenant references, grants to the app role.

ALTER TABLE "tasks" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "site_visits" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "message_templates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "messages" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "calls" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "smart_lists" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

ALTER TABLE "tasks" ADD CONSTRAINT "tasks_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "site_visits" ADD CONSTRAINT "site_visits_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "smart_lists" ADD CONSTRAINT "smart_lists_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint

-- References stay inside one tenant (foreign key checks bypass RLS).
CREATE UNIQUE INDEX "site_visits_tenant_id_uq" ON "site_visits" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "message_templates_tenant_id_uq" ON "message_templates" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_lead_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "site_visits" ADD CONSTRAINT "site_visits_lead_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "site_visits" ADD CONSTRAINT "site_visits_project_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "project_id") REFERENCES "projects"("tenant_id", "id") ON DELETE SET NULL ("project_id");
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_lead_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_template_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "template_id") REFERENCES "message_templates"("tenant_id", "id") ON DELETE SET NULL ("template_id");
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_visit_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "visit_id") REFERENCES "site_visits"("tenant_id", "id") ON DELETE SET NULL ("visit_id");
--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_lead_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
-- Retention: visits whose pickup address is still stored.
CREATE INDEX "site_visits_pickup_idx" ON "site_visits" ("tenant_id", "scheduled_at") WHERE "pickup_address_enc" IS NOT NULL;
--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON "tasks", "site_visits", "message_templates", "messages", "calls", "smart_lists" TO homediza_app;
