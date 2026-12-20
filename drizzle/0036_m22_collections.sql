ALTER TYPE "public"."notification_kind" ADD VALUE 'collection_followup';--> statement-breakpoint
CREATE TABLE "invoice_followups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"note" text NOT NULL,
	"promised_on" date,
	"next_on" date,
	"reminded_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invoice_followups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invoice_payments" ADD COLUMN "tds_certificate_on" date;--> statement-breakpoint
CREATE INDEX "invoice_followups_invoice_idx" ON "invoice_followups" USING btree ("tenant_id","invoice_id","created_at");--> statement-breakpoint
CREATE INDEX "invoice_followups_next_idx" ON "invoice_followups" USING btree ("tenant_id","next_on");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "invoice_followups" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M22 security: FORCE RLS, tenant foreign key, same-tenant reference, invariants, grants.
ALTER TABLE "invoice_followups" FORCE ROW LEVEL SECURITY;
ALTER TABLE "invoice_followups" ADD CONSTRAINT "invoice_followups_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
-- A follow-up note belongs to an invoice of the same firm and goes with it.
ALTER TABLE "invoice_followups" ADD CONSTRAINT "invoice_followups_invoice_same_tenant_fk" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "invoice_followups" ADD CONSTRAINT "invoice_followups_note_len" CHECK (char_length("note") BETWEEN 2 AND 500);
GRANT SELECT, INSERT, UPDATE, DELETE ON "invoice_followups" TO homediza_app;
