CREATE TYPE "public"."paper_code_channel" AS ENUM('sms', 'email');--> statement-breakpoint
CREATE TYPE "public"."paper_kind" AS ENUM('booking_form', 'allotment_letter');--> statement-breakpoint
CREATE TYPE "public"."paper_status" AS ENUM('draft', 'sent', 'accepted', 'declined', 'withdrawn');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'paper_answered';--> statement-breakpoint
CREATE TABLE "booking_papers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"kind" "paper_kind" NOT NULL,
	"number" text NOT NULL,
	"status" "paper_status" DEFAULT 'draft' NOT NULL,
	"template_version" integer DEFAULT 0 NOT NULL,
	"snapshot" jsonb NOT NULL,
	"content_hash" text,
	"sent_at" timestamp with time zone,
	"sent_by" uuid,
	"accepted_at" timestamp with time zone,
	"accepted_via" "paper_code_channel",
	"declined_at" timestamp with time zone,
	"decline_reason" text,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" uuid,
	"code_hash" text,
	"code_expires_at" timestamp with time zone,
	"code_channel" "paper_code_channel",
	"code_window_at" timestamp with time zone,
	"codes_sent" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "booking_papers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "paper_templates" (
	"tenant_id" uuid NOT NULL,
	"kind" "paper_kind" NOT NULL,
	"body" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paper_templates_tenant_id_kind_pk" PRIMARY KEY("tenant_id","kind")
);
--> statement-breakpoint
ALTER TABLE "paper_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "booking_papers_number_idx" ON "booking_papers" USING btree ("tenant_id","number");--> statement-breakpoint
CREATE INDEX "booking_papers_booking_idx" ON "booking_papers" USING btree ("tenant_id","booking_id");--> statement-breakpoint
CREATE INDEX "booking_papers_lead_idx" ON "booking_papers" USING btree ("tenant_id","lead_id");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_papers_live_idx" ON "booking_papers" USING btree ("tenant_id","booking_id","kind") WHERE status in ('draft', 'sent', 'accepted');--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "booking_papers" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "paper_templates" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M28 security: FORCE RLS, tenant foreign keys, same-tenant references, invariants, grants.
ALTER TABLE "booking_papers" FORCE ROW LEVEL SECURITY;
ALTER TABLE "paper_templates" FORCE ROW LEVEL SECURITY;
ALTER TABLE "booking_papers" ADD CONSTRAINT "booking_papers_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
ALTER TABLE "paper_templates" ADD CONSTRAINT "paper_templates_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
-- A paper's booking and lead belong to the same firm; purging either takes the paper.
ALTER TABLE "booking_papers" ADD CONSTRAINT "booking_papers_booking_same_tenant_fk" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "bookings"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "booking_papers" ADD CONSTRAINT "booking_papers_lead_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "booking_papers" ADD CONSTRAINT "booking_papers_shape" CHECK (
  "number" ~ '^(BF|AL)/[0-9]{4}-[0-9]{2}/[0-9]{4,}$'
  AND jsonb_typeof("snapshot") = 'object'
  AND ("decline_reason" IS NULL OR char_length("decline_reason") <= 500)
  AND "codes_sent" >= 0
  AND ("status" <> 'accepted' OR ("accepted_at" IS NOT NULL AND "content_hash" IS NOT NULL))
  AND ("status" = 'draft' OR "sent_at" IS NOT NULL OR "status" = 'withdrawn')
);
ALTER TABLE "paper_templates" ADD CONSTRAINT "paper_templates_shape" CHECK (
  char_length("body") BETWEEN 20 AND 6000 AND "version" >= 1
);
GRANT SELECT, INSERT, UPDATE, DELETE ON "booking_papers" TO homediza_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "paper_templates" TO homediza_app;
