-- M3 security: FORCE RLS, tenant foreign keys, same-tenant references, grants to the app role.

ALTER TABLE "inbound_sources" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inbound_leads" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "routing_rules" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "notifications" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

ALTER TABLE "inbound_sources" ADD CONSTRAINT "inbound_sources_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "inbound_leads" ADD CONSTRAINT "inbound_leads_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "routing_rules" ADD CONSTRAINT "routing_rules_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint

-- References stay inside one tenant (foreign key checks bypass RLS).
CREATE UNIQUE INDEX "inbound_sources_tenant_id_uq" ON "inbound_sources" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "teams_tenant_id_uq" ON "teams" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "inbound_sources" ADD CONSTRAINT "inbound_sources_project_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "project_id") REFERENCES "projects"("tenant_id", "id") ON DELETE SET NULL ("project_id");
--> statement-breakpoint
ALTER TABLE "inbound_leads" ADD CONSTRAINT "inbound_leads_source_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "source_id") REFERENCES "inbound_sources"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "inbound_leads" ADD CONSTRAINT "inbound_leads_lead_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE SET NULL ("lead_id");
--> statement-breakpoint
ALTER TABLE "routing_rules" ADD CONSTRAINT "routing_rules_team_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "team_id") REFERENCES "teams"("tenant_id", "id") ON DELETE SET NULL ("team_id");
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_lead_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint

-- SLA sweep: leads still waiting for a first response.
CREATE INDEX "leads_sla_waiting_idx" ON "leads" ("tenant_id", "first_response_due_at") WHERE "first_responded_at" IS NULL AND "sla_breached_at" IS NULL AND "deleted_at" IS NULL;
--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON "inbound_sources", "inbound_leads", "routing_rules", "notifications" TO homediza_app;
