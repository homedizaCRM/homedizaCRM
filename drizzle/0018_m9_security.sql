-- M9 security: FORCE RLS, tenant foreign keys, invariants, grants for data_requests.

ALTER TABLE "data_requests" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
-- The contact must belong to the same firm; if retention later purges it, the request stays.
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_contact_fk" FOREIGN KEY ("tenant_id", "contact_id") REFERENCES "contacts"("tenant_id", "id") ON DELETE SET NULL ("contact_id");
--> statement-breakpoint
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_due_chk" CHECK ("due_on" >= "received_on");
--> statement-breakpoint
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_text_chk" CHECK (char_length(coalesce("details", '')) <= 1000 AND char_length(coalesce("resolution", '')) <= 1000);
--> statement-breakpoint
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_resolved_chk" CHECK (("status" = 'open') = ("resolved_at" IS NULL));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "data_requests" TO homediza_app;
