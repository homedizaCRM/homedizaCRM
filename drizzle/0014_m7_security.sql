-- M7 security: FORCE RLS, tenant foreign keys, same-tenant references, invariants, grants.

ALTER TABLE "bookings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "booking_payments" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "commission_rules" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "invoice_counters" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "invoices" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "invoice_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "invoice_payments" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

ALTER TABLE "bookings" ADD CONSTRAINT "bookings_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "booking_payments" ADD CONSTRAINT "booking_payments_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "invoice_counters" ADD CONSTRAINT "invoice_counters_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "invoice_payments" ADD CONSTRAINT "invoice_payments_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint

-- References stay inside one tenant (foreign key checks bypass RLS).
CREATE UNIQUE INDEX "developers_tenant_id_uq" ON "developers" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_tenant_id_uq" ON "bookings" ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_tenant_id_uq" ON "invoices" ("tenant_id", "id");
--> statement-breakpoint
-- A booking is a financial record: its lead cannot be deleted while it exists (retention skips such leads).
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_lead_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_unit_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "unit_id") REFERENCES "units"("tenant_id", "id") ON DELETE SET NULL ("unit_id");
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_project_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "project_id") REFERENCES "projects"("tenant_id", "id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_developer_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "developer_id") REFERENCES "developers"("tenant_id", "id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "booking_payments" ADD CONSTRAINT "booking_payments_booking_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "bookings"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_developer_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "developer_id") REFERENCES "developers"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_project_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "project_id") REFERENCES "projects"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_booking_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "bookings"("tenant_id", "id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_developer_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "developer_id") REFERENCES "developers"("tenant_id", "id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "invoice_payments" ADD CONSTRAINT "invoice_payments_invoice_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE CASCADE;
--> statement-breakpoint

-- Invariants.
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_values_positive" CHECK ("agreement_value_paise" > 0 AND "commission_paise" >= 0 AND "commission_bps" BETWEEN 0 AND 2000);
--> statement-breakpoint
ALTER TABLE "booking_payments" ADD CONSTRAINT "booking_payments_amounts" CHECK ("amount_paise" > 0 AND "received_paise" >= 0);
--> statement-breakpoint
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_target" CHECK ("developer_id" IS NOT NULL OR "project_id" IS NOT NULL);
--> statement-breakpoint
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_rules_rate" CHECK ("percent_bps" BETWEEN 1 AND 2000);
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_number_when_issued" CHECK ("status" = 'draft' OR ("number" IS NOT NULL AND "fy" IS NOT NULL AND "seq" IS NOT NULL AND "invoice_date" IS NOT NULL));
--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_fy_seq_uq" ON "invoices" ("tenant_id", "fy", "seq") WHERE "seq" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "invoice_payments" ADD CONSTRAINT "invoice_payments_amounts" CHECK ("amount_paise" >= 0 AND "tds_paise" >= 0 AND "amount_paise" + "tds_paise" > 0);
--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON "bookings", "booking_payments", "commission_rules", "invoices", "invoice_lines", "invoice_payments" TO homediza_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "invoice_counters" TO homediza_app;
