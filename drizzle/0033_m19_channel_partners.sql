CREATE TYPE "public"."channel_payout_status" AS ENUM('due', 'paid', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'partner_payout';--> statement-breakpoint
CREATE TABLE "channel_partner_payouts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"registration_id" uuid NOT NULL,
	"partner_user_id" uuid NOT NULL,
	"payout_bps" integer NOT NULL,
	"amount_paise" bigint NOT NULL,
	"status" "channel_payout_status" DEFAULT 'due' NOT NULL,
	"paid_on" date,
	"reference" text,
	"paid_by" uuid,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "channel_partner_payouts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "channel_partner_profiles" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"firm_name" text NOT NULL,
	"rera_number" text,
	"payout_bps" integer DEFAULT 100 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_partner_profiles_tenant_id_user_id_pk" PRIMARY KEY("tenant_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "channel_partner_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "channel_partner_registrations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"partner_user_id" uuid NOT NULL,
	"registered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"protected_until" timestamp with time zone NOT NULL,
	"released_at" timestamp with time zone,
	"released_by" uuid,
	"release_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "channel_partner_registrations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "partner_protection_days" integer DEFAULT 90 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_partner_payouts_booking_uq" ON "channel_partner_payouts" USING btree ("tenant_id","booking_id");--> statement-breakpoint
CREATE INDEX "channel_partner_payouts_partner_idx" ON "channel_partner_payouts" USING btree ("tenant_id","partner_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_partner_registrations_lead_uq" ON "channel_partner_registrations" USING btree ("tenant_id","lead_id");--> statement-breakpoint
CREATE INDEX "channel_partner_registrations_partner_idx" ON "channel_partner_registrations" USING btree ("tenant_id","partner_user_id");--> statement-breakpoint
CREATE INDEX "channel_partner_registrations_contact_idx" ON "channel_partner_registrations" USING btree ("tenant_id","contact_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "channel_partner_payouts" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "channel_partner_profiles" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "channel_partner_registrations" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M19 security: FORCE RLS, tenant foreign keys, same-tenant references, invariants, grants.
ALTER TABLE "channel_partner_profiles" FORCE ROW LEVEL SECURITY;
ALTER TABLE "channel_partner_registrations" FORCE ROW LEVEL SECURITY;
ALTER TABLE "channel_partner_payouts" FORCE ROW LEVEL SECURITY;
ALTER TABLE "channel_partner_profiles" ADD CONSTRAINT "channel_partner_profiles_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
ALTER TABLE "channel_partner_registrations" ADD CONSTRAINT "channel_partner_registrations_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
ALTER TABLE "channel_partner_payouts" ADD CONSTRAINT "channel_partner_payouts_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
CREATE UNIQUE INDEX "channel_partner_registrations_tenant_id_uq" ON "channel_partner_registrations" ("tenant_id", "id");
-- A profile belongs to a member of the same firm.
ALTER TABLE "channel_partner_profiles" ADD CONSTRAINT "channel_partner_profiles_member_fk" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "memberships"("tenant_id", "user_id") ON DELETE CASCADE;
-- A registration goes with its lead. Its buyer must exist: merges move registrations first.
ALTER TABLE "channel_partner_registrations" ADD CONSTRAINT "channel_partner_registrations_lead_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "channel_partner_registrations" ADD CONSTRAINT "channel_partner_registrations_contact_same_tenant_fk" FOREIGN KEY ("tenant_id", "contact_id") REFERENCES "contacts"("tenant_id", "id");
-- Payouts are money records: their booking and registration cannot disappear under them.
ALTER TABLE "channel_partner_payouts" ADD CONSTRAINT "channel_partner_payouts_booking_same_tenant_fk" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "bookings"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "channel_partner_payouts" ADD CONSTRAINT "channel_partner_payouts_registration_same_tenant_fk" FOREIGN KEY ("tenant_id", "registration_id") REFERENCES "channel_partner_registrations"("tenant_id", "id") ON DELETE RESTRICT;
ALTER TABLE "channel_partner_profiles" ADD CONSTRAINT "channel_partner_profiles_shape" CHECK (
  length("firm_name") BETWEEN 1 AND 120
  AND ("rera_number" IS NULL OR length("rera_number") BETWEEN 4 AND 40)
  AND "payout_bps" BETWEEN 0 AND 500
);
ALTER TABLE "channel_partner_registrations" ADD CONSTRAINT "channel_partner_registrations_shape" CHECK (
  "protected_until" > "registered_at"
  AND ("released_at" IS NULL) = ("released_by" IS NULL)
  AND ("release_reason" IS NULL OR length("release_reason") BETWEEN 2 AND 300)
);
ALTER TABLE "channel_partner_payouts" ADD CONSTRAINT "channel_partner_payouts_shape" CHECK (
  "payout_bps" BETWEEN 0 AND 500
  AND "amount_paise" >= 0
  AND ("status" = 'paid') = ("paid_on" IS NOT NULL)
  AND ("status" = 'cancelled') = ("cancelled_at" IS NOT NULL)
  AND ("reference" IS NULL OR length("reference") <= 60)
);
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_partner_protection_days" CHECK ("partner_protection_days" IN (30, 60, 90, 180));
GRANT SELECT, INSERT, UPDATE, DELETE ON "channel_partner_profiles" TO homediza_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "channel_partner_registrations" TO homediza_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "channel_partner_payouts" TO homediza_app;
