-- M6 security: FORCE RLS, tenant foreign key, same-tenant lead reference, grants to the app role.

ALTER TABLE "share_links" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
-- A link goes with its lead (retention purges and erasure delete leads).
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_lead_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_units_count" CHECK (cardinality("unit_ids") BETWEEN 1 AND 12);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "share_links" TO homediza_app;
