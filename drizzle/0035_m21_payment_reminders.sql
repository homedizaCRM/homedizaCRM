CREATE TYPE "public"."payment_reminder_kind" AS ENUM('before', 'overdue', 'manual');--> statement-breakpoint
CREATE TABLE "payment_reminders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"kind" "payment_reminder_kind" NOT NULL,
	"sent_on" date NOT NULL,
	"due_on" date,
	"message_id" uuid,
	"emailed" boolean DEFAULT false NOT NULL,
	"skip_reason" text,
	"sent_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payment_reminders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "payment_reminders" jsonb DEFAULT '{"enabled":false,"daysBefore":[7,1],"overdueEvery":7,"overdueMax":3,"email":true,"whatsappTemplateId":null}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "reminders_paused_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "payment_reminders_booking_idx" ON "payment_reminders" USING btree ("tenant_id","booking_id");--> statement-breakpoint
CREATE INDEX "payment_reminders_payment_idx" ON "payment_reminders" USING btree ("tenant_id","payment_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "payment_reminders" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M21 security: FORCE RLS, tenant foreign key, same-tenant references, de-duplication, invariants, grants.
ALTER TABLE "payment_reminders" FORCE ROW LEVEL SECURITY;
ALTER TABLE "payment_reminders" ADD CONSTRAINT "payment_reminders_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS "booking_payments_tenant_id_uq" ON "booking_payments" ("tenant_id", "id");
-- A reminder goes with its booking and its instalment.
ALTER TABLE "payment_reminders" ADD CONSTRAINT "payment_reminders_booking_same_tenant_fk" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "bookings"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "payment_reminders" ADD CONSTRAINT "payment_reminders_payment_same_tenant_fk" FOREIGN KEY ("tenant_id", "payment_id") REFERENCES "booking_payments"("tenant_id", "id") ON DELETE CASCADE;
-- At most one reminder per instalment, kind and day: the sweep can run often without repeating.
CREATE UNIQUE INDEX "payment_reminders_once_uq" ON "payment_reminders" ("tenant_id", "payment_id", "kind", "sent_on");
ALTER TABLE "payment_reminders" ADD CONSTRAINT "payment_reminders_shape" CHECK (
  ("kind" = 'manual') = ("sent_by" IS NOT NULL)
  AND ("skip_reason" IS NULL OR "skip_reason" IN ('no_channel', 'no_consent', 'no_phone', 'no_email', 'template_off'))
);
GRANT SELECT, INSERT, UPDATE, DELETE ON "payment_reminders" TO homediza_app;
