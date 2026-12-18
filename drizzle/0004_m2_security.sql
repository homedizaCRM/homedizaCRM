-- M2 security: FORCE RLS, tenant foreign keys, same-tenant references, grants to the app role.

-- 1. FORCE RLS on every new tenant table
ALTER TABLE "pipelines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pipeline_stages" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "contacts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "leads" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "lead_projects" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "notes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "attachments" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "activities" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "lead_merges" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "consents" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "lead_imports" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "lead_import_rows" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 2. tenant_id -> tenants(id)
ALTER TABLE "pipelines" ADD CONSTRAINT "pipelines_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "lead_projects" ADD CONSTRAINT "lead_projects_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "lead_merges" ADD CONSTRAINT "lead_merges_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "lead_imports" ADD CONSTRAINT "lead_imports_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "lead_import_rows" ADD CONSTRAINT "lead_import_rows_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint

-- 3. References must stay inside one tenant. Foreign key checks bypass RLS, so a row in tenant A
--    could otherwise point at a row id from tenant B. Composite keys make that impossible.
CREATE UNIQUE INDEX "pipelines_tenant_id_uq" ON "pipelines" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "pipeline_stages_tenant_id_uq" ON "pipeline_stages" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_tenant_id_uq" ON "contacts" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "leads_tenant_id_uq" ON "leads" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "projects_tenant_id_uq" ON "projects" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "lead_imports_tenant_id_uq" ON "lead_imports" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "pipeline_stages" ADD CONSTRAINT "pipeline_stages_pipeline_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "pipeline_id") REFERENCES "pipelines"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_contact_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "contact_id") REFERENCES "contacts"("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_pipeline_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "pipeline_id") REFERENCES "pipelines"("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_stage_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "stage_id") REFERENCES "pipeline_stages"("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "lead_projects" ADD CONSTRAINT "lead_projects_lead_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "lead_projects" ADD CONSTRAINT "lead_projects_project_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "project_id") REFERENCES "projects"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_lead_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_lead_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_contact_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "contact_id") REFERENCES "contacts"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "lead_import_rows" ADD CONSTRAINT "lead_import_rows_import_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "import_id") REFERENCES "lead_imports"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint

-- 4. At most one default pipeline per firm
CREATE UNIQUE INDEX "pipelines_one_default_uq" ON "pipelines" ("tenant_id") WHERE "is_default";
--> statement-breakpoint

-- 5. Grants: the app role works these tables under RLS. It owns none of them.
GRANT SELECT, INSERT, UPDATE, DELETE ON "pipelines", "pipeline_stages", "contacts", "leads", "lead_projects", "notes", "attachments", "activities", "lead_merges", "consents", "lead_imports", "lead_import_rows" TO homediza_app;
