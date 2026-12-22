CREATE TYPE "public"."campaign_channel" AS ENUM('whatsapp', 'email');--> statement-breakpoint
CREATE TYPE "public"."campaign_recipient_status" AS ENUM('queued', 'sent', 'skipped', 'failed');--> statement-breakpoint
CREATE TYPE "public"."campaign_skip_reason" AS ENUM('no_consent', 'no_phone', 'no_email', 'gone', 'error');--> statement-breakpoint
CREATE TYPE "public"."campaign_status" AS ENUM('draft', 'scheduled', 'sending', 'sent', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."activity_kind" ADD VALUE 'campaign';--> statement-breakpoint
CREATE TABLE "ad_spends" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"month" date NOT NULL,
	"source" "lead_source" NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"amount_paise" bigint NOT NULL,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ad_spends" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "campaign_recipients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"status" "campaign_recipient_status" DEFAULT 'queued' NOT NULL,
	"skip_reason" "campaign_skip_reason",
	"message_id" uuid,
	"unsub_hash" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campaign_recipients" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"channel" "campaign_channel" NOT NULL,
	"status" "campaign_status" DEFAULT 'draft' NOT NULL,
	"audience" jsonb DEFAULT '{"view":"open","stageIds":[],"sources":[],"purposes":[],"bhk":[],"localities":[],"tags":[],"ownerIds":[],"createdFrom":null,"createdTo":null,"idleDays":null}'::jsonb NOT NULL,
	"template_id" uuid,
	"template_custom" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"email_subject" text,
	"email_body" text,
	"send_on" date,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"sent_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campaigns" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "ad_spends_month_source_uq" ON "ad_spends" USING btree ("tenant_id","month","source","label");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_recipients_contact_uq" ON "campaign_recipients" USING btree ("tenant_id","campaign_id","contact_id");--> statement-breakpoint
CREATE INDEX "campaign_recipients_status_idx" ON "campaign_recipients" USING btree ("tenant_id","campaign_id","status");--> statement-breakpoint
CREATE INDEX "campaign_recipients_lead_idx" ON "campaign_recipients" USING btree ("tenant_id","lead_id");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_recipients_unsub_uq" ON "campaign_recipients" USING btree ("tenant_id","unsub_hash") WHERE unsub_hash IS NOT NULL;--> statement-breakpoint
CREATE INDEX "campaigns_status_idx" ON "campaigns" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "ad_spends" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "campaign_recipients" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "campaigns" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M24 security: FORCE RLS, tenant foreign keys, same-tenant references, invariants, grants.
ALTER TABLE "campaigns" FORCE ROW LEVEL SECURITY;
ALTER TABLE "campaign_recipients" FORCE ROW LEVEL SECURITY;
ALTER TABLE "ad_spends" FORCE ROW LEVEL SECURITY;
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
ALTER TABLE "ad_spends" ADD CONSTRAINT "ad_spends_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
CREATE UNIQUE INDEX "campaigns_tenant_id_uq" ON "campaigns" ("tenant_id", "id");
CREATE UNIQUE INDEX "messages_tenant_id_uq" ON "messages" ("tenant_id", "id");
-- A campaign's template, people and messages all belong to the same firm.
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_template_same_tenant_fk" FOREIGN KEY ("tenant_id", "template_id") REFERENCES "message_templates"("tenant_id", "id") ON DELETE SET NULL ("template_id");
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_campaign_same_tenant_fk" FOREIGN KEY ("tenant_id", "campaign_id") REFERENCES "campaigns"("tenant_id", "id") ON DELETE CASCADE;
-- Erasing or purging a lead or contact takes their place on every campaign list with it.
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_lead_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_contact_same_tenant_fk" FOREIGN KEY ("tenant_id", "contact_id") REFERENCES "contacts"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_message_same_tenant_fk" FOREIGN KEY ("tenant_id", "message_id") REFERENCES "messages"("tenant_id", "id") ON DELETE SET NULL ("message_id");
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_shape" CHECK (
  char_length("name") BETWEEN 2 AND 80
  AND ("channel" <> 'email' OR "email_body" IS NULL OR char_length("email_body") <= 4000)
  AND ("status" <> 'scheduled' OR "send_on" IS NOT NULL)
  AND ("status" NOT IN ('sending', 'sent') OR ("started_at" IS NOT NULL AND "sent_by" IS NOT NULL))
);
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_shape" CHECK (
  ("status" = 'skipped') = ("skip_reason" IS NOT NULL)
  AND ("status" <> 'sent' OR "sent_at" IS NOT NULL)
);
ALTER TABLE "ad_spends" ADD CONSTRAINT "ad_spends_shape" CHECK (
  extract(day FROM "month") = 1 AND "amount_paise" >= 0 AND char_length("label") <= 60
);
GRANT SELECT, INSERT, UPDATE, DELETE ON "campaigns" TO homediza_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "campaign_recipients" TO homediza_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "ad_spends" TO homediza_app;
