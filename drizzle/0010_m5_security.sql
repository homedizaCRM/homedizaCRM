-- M5 security: FORCE RLS, tenant foreign keys, same-tenant references, grants to the app role.

ALTER TABLE "towers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "units" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "price_sheets" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "project_media" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

ALTER TABLE "towers" ADD CONSTRAINT "towers_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "price_sheets" ADD CONSTRAINT "price_sheets_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "project_media" ADD CONSTRAINT "project_media_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint

-- References stay inside one tenant (foreign key checks bypass RLS).
CREATE UNIQUE INDEX "towers_tenant_id_uq" ON "towers" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "units_tenant_id_uq" ON "units" ("tenant_id", "id");
--> statement-breakpoint
ALTER TABLE "towers" ADD CONSTRAINT "towers_project_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "project_id") REFERENCES "projects"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_project_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "project_id") REFERENCES "projects"("tenant_id", "id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_tower_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "tower_id") REFERENCES "towers"("tenant_id", "id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "price_sheets" ADD CONSTRAINT "price_sheets_project_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "project_id") REFERENCES "projects"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "project_media" ADD CONSTRAINT "project_media_project_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "project_id") REFERENCES "projects"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint

-- One unit number per tower, or per project when the project has no towers.
CREATE UNIQUE INDEX "units_tower_number_uq" ON "units" ("tenant_id", "tower_id", lower("unit_number")) WHERE "tower_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "units_project_number_uq" ON "units" ("tenant_id", "project_id", lower("unit_number")) WHERE "tower_id" IS NULL AND "project_id" IS NOT NULL;
--> statement-breakpoint
-- Hold expiry sweep.
CREATE INDEX "units_hold_idx" ON "units" ("tenant_id", "hold_until") WHERE "status" = 'hold';
--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_area_positive" CHECK ("carpet_sqft" IS NULL OR "carpet_sqft" > 0);
--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_price_positive" CHECK ("price_paise" IS NULL OR "price_paise" >= 0);
--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON "towers", "units", "price_sheets", "project_media" TO homediza_app;
