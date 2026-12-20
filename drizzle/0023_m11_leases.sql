CREATE TYPE "public"."lease_status" AS ENUM('active', 'renewed', 'ended', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."activity_kind" ADD VALUE 'lease';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'lease_renewal';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'lease_ended';--> statement-breakpoint
CREATE TABLE "leases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"agent_id" uuid,
	"status" "lease_status" DEFAULT 'active' NOT NULL,
	"start_on" date NOT NULL,
	"end_on" date NOT NULL,
	"months" integer NOT NULL,
	"lock_in_months" integer DEFAULT 0 NOT NULL,
	"notice_months" integer DEFAULT 1 NOT NULL,
	"rent_paise" bigint NOT NULL,
	"deposit_paise" bigint DEFAULT 0 NOT NULL,
	"escalation_bps" integer DEFAULT 0 NOT NULL,
	"brokerage_owner_paise" bigint DEFAULT 0 NOT NULL,
	"brokerage_tenant_paise" bigint DEFAULT 0 NOT NULL,
	"renewed_from_id" uuid,
	"ended_on" date,
	"end_reason" text,
	"notes" text,
	"renewal_nudged_at" timestamp with time zone,
	"end_nudged_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "leases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "leases_end_idx" ON "leases" USING btree ("tenant_id","status","end_on");--> statement-breakpoint
CREATE INDEX "leases_unit_idx" ON "leases" USING btree ("tenant_id","unit_id");--> statement-breakpoint
CREATE INDEX "leases_lead_idx" ON "leases" USING btree ("tenant_id","lead_id");--> statement-breakpoint
CREATE INDEX "leases_owner_idx" ON "leases" USING btree ("tenant_id","owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "leases_one_active_uq" ON "leases" USING btree ("tenant_id","unit_id") WHERE status = 'active';--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "leases" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint

-- M11c security: FORCE RLS, tenant foreign key, same-tenant references, invariants, grants.
ALTER TABLE "leases" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "leases" ADD CONSTRAINT "leases_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
CREATE UNIQUE INDEX "leases_tenant_id_uq" ON "leases" ("tenant_id", "id");
--> statement-breakpoint
-- A lease keeps its home, owner and tenant's lead; retention removes old leases first.
ALTER TABLE "leases" ADD CONSTRAINT "leases_unit_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "unit_id") REFERENCES "units"("tenant_id", "id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "leases" ADD CONSTRAINT "leases_owner_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "owner_id") REFERENCES "contacts"("tenant_id", "id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "leases" ADD CONSTRAINT "leases_lead_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "leases" ADD CONSTRAINT "leases_renewed_from_same_tenant_fk" FOREIGN KEY ("tenant_id", "renewed_from_id") REFERENCES "leases"("tenant_id", "id") ON DELETE SET NULL ("renewed_from_id");
--> statement-breakpoint
ALTER TABLE "leases" ADD CONSTRAINT "leases_terms" CHECK (
  "months" BETWEEN 1 AND 120
  AND "lock_in_months" BETWEEN 0 AND "months"
  AND "notice_months" BETWEEN 0 AND 6
  AND "end_on" >= "start_on"
  AND "escalation_bps" BETWEEN 0 AND 3000
);
--> statement-breakpoint
ALTER TABLE "leases" ADD CONSTRAINT "leases_amounts" CHECK (
  "rent_paise" > 0 AND "deposit_paise" >= 0
  AND "brokerage_owner_paise" >= 0 AND "brokerage_tenant_paise" >= 0
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "leases" TO homediza_app;
