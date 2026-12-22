CREATE TYPE "public"."loan_case_status" AS ENUM('docs_pending', 'applied', 'sanctioned', 'disbursing', 'disbursed', 'rejected', 'withdrawn');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'loan_followup';--> statement-breakpoint
CREATE TABLE "loan_cases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"status" "loan_case_status" DEFAULT 'docs_pending' NOT NULL,
	"bank" text NOT NULL,
	"branch" text,
	"banker_name" text,
	"applied_paise" bigint,
	"sanctioned_paise" bigint,
	"disbursed_paise" bigint DEFAULT 0 NOT NULL,
	"rate_bps" integer,
	"tenure_months" integer,
	"applied_on" date,
	"sanctioned_on" date,
	"sanction_valid_till" date,
	"closed_reason" text,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"next_on" date,
	"next_note" text,
	"reminded_on" date,
	"sanction_warned_on" date,
	"fee_bps" integer DEFAULT 0 NOT NULL,
	"fee_received_on" date,
	"fee_received_paise" bigint,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "loan_cases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "loan_cases_booking_uq" ON "loan_cases" USING btree ("tenant_id","booking_id");--> statement-breakpoint
CREATE INDEX "loan_cases_tenant_status_idx" ON "loan_cases" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "loan_cases_tenant_next_idx" ON "loan_cases" USING btree ("tenant_id","next_on");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "loan_cases" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M25 security: FORCE RLS, tenant foreign key, same-tenant booking, invariants, grants.
ALTER TABLE "loan_cases" FORCE ROW LEVEL SECURITY;
ALTER TABLE "loan_cases" ADD CONSTRAINT "loan_cases_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
-- A loan file belongs to a booking of the same firm and goes with it.
ALTER TABLE "loan_cases" ADD CONSTRAINT "loan_cases_booking_same_tenant_fk" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "bookings"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "loan_cases" ADD CONSTRAINT "loan_cases_shape" CHECK (
  char_length("bank") BETWEEN 2 AND 80
  AND ("branch" IS NULL OR char_length("branch") <= 80)
  AND ("banker_name" IS NULL OR char_length("banker_name") <= 80)
  AND ("next_note" IS NULL OR char_length("next_note") <= 300)
  AND ("closed_reason" IS NULL OR char_length("closed_reason") <= 300)
  AND coalesce("applied_paise", 0) >= 0
  AND coalesce("sanctioned_paise", 0) >= 0
  AND "disbursed_paise" >= 0
  AND ("sanctioned_paise" IS NULL OR "disbursed_paise" <= "sanctioned_paise")
  AND ("rate_bps" IS NULL OR "rate_bps" BETWEEN 1 AND 3000)
  AND ("tenure_months" IS NULL OR "tenure_months" BETWEEN 12 AND 480)
  AND "fee_bps" BETWEEN 0 AND 500
  AND coalesce("fee_received_paise", 0) >= 0
  AND ("fee_received_on" IS NULL) = ("fee_received_paise" IS NULL)
  AND ("status" NOT IN ('sanctioned', 'disbursing', 'disbursed') OR "sanctioned_paise" IS NOT NULL)
  AND (jsonb_typeof("checklist") = 'array' AND jsonb_array_length("checklist") <= 30)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON "loan_cases" TO homediza_app;
