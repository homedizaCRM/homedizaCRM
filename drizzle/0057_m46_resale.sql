CREATE TYPE "public"."resale_deal_status" AS ENUM('token', 'agreement', 'registered', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."resale_offer_status" AS ENUM('open', 'countered', 'accepted', 'declined', 'withdrawn');--> statement-breakpoint
ALTER TYPE "public"."activity_kind" ADD VALUE IF NOT EXISTS 'resale';--> statement-breakpoint
CREATE TABLE "resale_deals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"offer_id" uuid,
	"agent_id" uuid,
	"status" "resale_deal_status" DEFAULT 'token' NOT NULL,
	"price_paise" bigint NOT NULL,
	"token_paise" bigint DEFAULT 0 NOT NULL,
	"token_on" date NOT NULL,
	"agreement_on" date,
	"registration_on" date,
	"brokerage_seller_paise" bigint DEFAULT 0 NOT NULL,
	"brokerage_buyer_paise" bigint DEFAULT 0 NOT NULL,
	"papers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notes" text,
	"cancelled_on" date,
	"cancel_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "resale_deals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "resale_offers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"amount_paise" bigint NOT NULL,
	"counter_paise" bigint,
	"status" "resale_offer_status" DEFAULT 'open' NOT NULL,
	"valid_till" date,
	"note" text,
	"offered_on" date NOT NULL,
	"decided_on" date,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "resale_offers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "resale_deal_id" uuid;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "resale_side" text;--> statement-breakpoint
ALTER TABLE "resale_deals" ADD CONSTRAINT "resale_deals_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resale_deals" ADD CONSTRAINT "resale_deals_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resale_deals" ADD CONSTRAINT "resale_deals_offer_id_resale_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."resale_offers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resale_offers" ADD CONSTRAINT "resale_offers_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resale_offers" ADD CONSTRAINT "resale_offers_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "resale_deals_status_idx" ON "resale_deals" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "resale_deals_lead_idx" ON "resale_deals" USING btree ("tenant_id","lead_id");--> statement-breakpoint
CREATE INDEX "resale_deals_owner_idx" ON "resale_deals" USING btree ("tenant_id","owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "resale_deals_one_live_uq" ON "resale_deals" USING btree ("tenant_id","unit_id") WHERE status <> 'cancelled';--> statement-breakpoint
CREATE INDEX "resale_offers_unit_idx" ON "resale_offers" USING btree ("tenant_id","unit_id","status");--> statement-breakpoint
CREATE INDEX "resale_offers_lead_idx" ON "resale_offers" USING btree ("tenant_id","lead_id");--> statement-breakpoint
CREATE UNIQUE INDEX "resale_offers_one_live_uq" ON "resale_offers" USING btree ("tenant_id","unit_id","lead_id") WHERE status IN ('open', 'countered');--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "resale_deals" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "resale_offers" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- Hand-written (M46): FORCE RLS, tenant FKs, the invoice's deal FK, value checks, grants.
ALTER TABLE "resale_offers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "resale_deals" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "resale_offers" ADD CONSTRAINT "resale_offers_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "resale_deals" ADD CONSTRAINT "resale_deals_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_resale_deal_fk" FOREIGN KEY ("resale_deal_id") REFERENCES "public"."resale_deals"("id");
--> statement-breakpoint
CREATE INDEX "invoices_resale_deal_idx" ON "invoices" ("tenant_id", "resale_deal_id") WHERE "resale_deal_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_resale_side" CHECK (
  ("resale_deal_id" IS NULL AND "resale_side" IS NULL)
  OR ("resale_deal_id" IS NOT NULL AND "resale_side" IN ('seller', 'buyer'))
);
--> statement-breakpoint
ALTER TABLE "resale_offers" ADD CONSTRAINT "resale_offers_shape" CHECK (
  "amount_paise" > 0
  AND ("counter_paise" IS NULL OR "counter_paise" > 0)
  AND ("note" IS NULL OR length("note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "resale_deals" ADD CONSTRAINT "resale_deals_shape" CHECK (
  "price_paise" > 0
  AND "token_paise" >= 0 AND "token_paise" <= "price_paise"
  AND "brokerage_seller_paise" >= 0 AND "brokerage_buyer_paise" >= 0
  AND ("notes" IS NULL OR length("notes") <= 2000)
  AND ("cancel_reason" IS NULL OR length("cancel_reason") <= 200)
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "resale_offers", "resale_deals" TO homediza_app;
