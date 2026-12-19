-- M8 security: FORCE RLS, tenant foreign keys, invariants, grants.

ALTER TABLE "custom_field_defs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "saved_reports" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "custom_field_defs" ADD CONSTRAINT "custom_field_defs_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "saved_reports" ADD CONSTRAINT "saved_reports_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint

-- Keys are short snake_case; labels and option lists are bounded.
ALTER TABLE "custom_field_defs" ADD CONSTRAINT "custom_field_defs_key_chk" CHECK ("key" ~ '^[a-z][a-z0-9_]{1,39}$');
--> statement-breakpoint
ALTER TABLE "custom_field_defs" ADD CONSTRAINT "custom_field_defs_options_chk" CHECK (cardinality("options") <= 30);
--> statement-breakpoint
-- Custom values are always a JSON object, and small.
ALTER TABLE "leads" ADD CONSTRAINT "leads_custom_chk" CHECK (jsonb_typeof("custom") = 'object' AND pg_column_size("custom") < 16384);
--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_custom_chk" CHECK (jsonb_typeof("custom") = 'object' AND pg_column_size("custom") < 16384);
--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_custom_chk" CHECK (jsonb_typeof("custom") = 'object' AND pg_column_size("custom") < 16384);
--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_custom_chk" CHECK (jsonb_typeof("custom") = 'object' AND pg_column_size("custom") < 16384);
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_custom_chk" CHECK (jsonb_typeof("custom") = 'object' AND pg_column_size("custom") < 16384);
--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON "custom_field_defs", "saved_reports" TO homediza_app;
