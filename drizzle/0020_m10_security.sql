-- M10 security (ADR 0017): FORCE RLS, tenant foreign keys, invariants and grants for billing.

ALTER TABLE "subscriptions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "billing_invoices" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
-- GST invoices are kept for 8 years: a firm with invoices cannot be deleted by accident.
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_price_positive" CHECK ("price_per_seat_paise" > 0);
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_seats_positive" CHECK ("seats" >= 1);
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_provider_id_unique" UNIQUE ("provider_subscription_id");
--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_amounts" CHECK ("taxable_paise" >= 0 AND "total_paise" = "taxable_paise" + "cgst_paise" + "sgst_paise" + "igst_paise");
--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_period" CHECK ("period_end" >= "period_start");
--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_paid" CHECK (("status" = 'paid') = ("paid_at" IS NOT NULL));
--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_number_len" CHECK (char_length("number") <= 16);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "subscriptions" TO homediza_app;
--> statement-breakpoint
-- Issued invoices are never edited or deleted from the app.
GRANT SELECT, INSERT ON "billing_invoices" TO homediza_app;
--> statement-breakpoint
-- Global, no firm data: the next invoice number per financial year, bumped inside the firm's
-- transaction that issues the invoice (like rate_limits).
GRANT SELECT, INSERT, UPDATE ON "billing_invoice_counters" TO homediza_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "billing_webhook_events" TO homediza_app;
--> statement-breakpoint
-- Who runs the platform is an identity question: only the identity role can read it.
GRANT SELECT ON "platform_admins" TO homediza_auth;
