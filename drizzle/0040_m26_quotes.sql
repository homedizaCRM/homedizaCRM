CREATE TYPE "public"."quote_status" AS ENUM('open', 'booked', 'withdrawn');--> statement-breakpoint
ALTER TYPE "public"."activity_kind" ADD VALUE 'quote';--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"number" text NOT NULL,
	"lead_id" uuid NOT NULL,
	"unit_id" uuid,
	"project_id" uuid,
	"status" "quote_status" DEFAULT 'open' NOT NULL,
	"breakdown" jsonb NOT NULL,
	"agreement_paise" bigint NOT NULL,
	"total_paise" bigint NOT NULL,
	"valid_till" date NOT NULL,
	"note" text,
	"token_hash" text,
	"token_enc" text,
	"view_count" integer DEFAULT 0 NOT NULL,
	"last_viewed_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"booking_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "quotes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_number_uq" ON "quotes" USING btree ("tenant_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_token_uq" ON "quotes" USING btree ("tenant_id","token_hash");--> statement-breakpoint
CREATE INDEX "quotes_lead_idx" ON "quotes" USING btree ("tenant_id","lead_id");--> statement-breakpoint
CREATE INDEX "quotes_unit_idx" ON "quotes" USING btree ("tenant_id","unit_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "quotes" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M26 security: FORCE RLS, tenant foreign key, same-tenant references, invariants, grants.
ALTER TABLE "quotes" FORCE ROW LEVEL SECURITY;
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
-- A quote's lead, flat, project and booking all belong to the same firm. Purging a lead takes its quotes.
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_lead_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_unit_same_tenant_fk" FOREIGN KEY ("tenant_id", "unit_id") REFERENCES "units"("tenant_id", "id") ON DELETE SET NULL ("unit_id");
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_project_same_tenant_fk" FOREIGN KEY ("tenant_id", "project_id") REFERENCES "projects"("tenant_id", "id") ON DELETE SET NULL ("project_id");
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_booking_same_tenant_fk" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "bookings"("tenant_id", "id") ON DELETE SET NULL ("booking_id");
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_shape" CHECK (
  "number" ~ '^QT/[0-9]{4}-[0-9]{2}/[0-9]{4,}$'
  AND ("note" IS NULL OR char_length("note") <= 300)
  AND "agreement_paise" >= 0
  AND "total_paise" >= "agreement_paise"
  AND "view_count" >= 0
  AND jsonb_typeof("breakdown") = 'object'
);
GRANT SELECT, INSERT, UPDATE, DELETE ON "quotes" TO homediza_app;
