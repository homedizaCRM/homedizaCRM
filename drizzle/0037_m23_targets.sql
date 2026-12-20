CREATE TYPE "public"."incentive_kind" AS ENUM('booking', 'bonus');--> statement-breakpoint
CREATE TYPE "public"."incentive_status" AS ENUM('pending', 'approved', 'paid', 'cancelled');--> statement-breakpoint
CREATE TABLE "incentives" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"month" date NOT NULL,
	"kind" "incentive_kind" NOT NULL,
	"booking_id" uuid,
	"base_paise" bigint DEFAULT 0 NOT NULL,
	"share_bps" integer DEFAULT 0 NOT NULL,
	"amount_paise" bigint NOT NULL,
	"status" "incentive_status" DEFAULT 'pending' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"paid_on" date,
	"reference" text,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "incentives" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sales_targets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"month" date NOT NULL,
	"visits" integer DEFAULT 0 NOT NULL,
	"bookings" integer DEFAULT 0 NOT NULL,
	"value_paise" bigint DEFAULT 0 NOT NULL,
	"set_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_targets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "incentive_plan" jsonb DEFAULT '{"enabled":false,"shareBps":1000,"bonusPaise":"0"}'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "incentives_month_idx" ON "incentives" USING btree ("tenant_id","month");--> statement-breakpoint
CREATE INDEX "incentives_user_idx" ON "incentives" USING btree ("tenant_id","user_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_targets_member_month_uq" ON "sales_targets" USING btree ("tenant_id","user_id","month");--> statement-breakpoint
CREATE INDEX "sales_targets_month_idx" ON "sales_targets" USING btree ("tenant_id","month");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "incentives" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sales_targets" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M23 security: FORCE RLS, tenant foreign keys, same-tenant references, invariants, grants.
ALTER TABLE "sales_targets" FORCE ROW LEVEL SECURITY;
ALTER TABLE "incentives" FORCE ROW LEVEL SECURITY;
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
-- An incentive on a booking belongs to a booking of the same firm; a booking that has one can't be deleted.
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_booking_same_tenant_fk" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "bookings"("tenant_id", "id") ON DELETE RESTRICT;
-- One booking incentive per booking, one target bonus per member and month.
CREATE UNIQUE INDEX "incentives_booking_uq" ON "incentives" ("tenant_id", "booking_id") WHERE "kind" = 'booking';
CREATE UNIQUE INDEX "incentives_bonus_uq" ON "incentives" ("tenant_id", "user_id", "month") WHERE "kind" = 'bonus';
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_shape" CHECK (
  extract(day FROM "month") = 1 AND "visits" >= 0 AND "bookings" >= 0 AND "value_paise" >= 0
);
ALTER TABLE "incentives" ADD CONSTRAINT "incentives_shape" CHECK (
  extract(day FROM "month") = 1
  AND "amount_paise" >= 0
  AND ("kind" = 'booking') = ("booking_id" IS NOT NULL)
  AND ("status" <> 'paid' OR "paid_on" IS NOT NULL)
  AND ("status" NOT IN ('approved', 'paid') OR "approved_at" IS NOT NULL)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON "sales_targets" TO homediza_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "incentives" TO homediza_app;
