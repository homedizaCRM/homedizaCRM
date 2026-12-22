ALTER TYPE "public"."activity_kind" ADD VALUE 'whatsapp_in';--> statement-breakpoint
ALTER TYPE "public"."consent_source" ADD VALUE 'whatsapp';--> statement-breakpoint
ALTER TYPE "public"."lead_source" ADD VALUE 'whatsapp' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'wa_message';--> statement-breakpoint
ALTER TYPE "public"."message_status" ADD VALUE 'received';--> statement-breakpoint
CREATE TABLE "wa_threads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"last_message_at" timestamp with time zone NOT NULL,
	"last_direction" text NOT NULL,
	"last_inbound_at" timestamp with time zone,
	"preview_enc" text,
	"unread" integer DEFAULT 0 NOT NULL,
	"done_at" timestamp with time zone,
	"done_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "wa_threads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "template_name" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "direction" text DEFAULT 'out' NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "kind" text DEFAULT 'template' NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "media_type" text;--> statement-breakpoint
ALTER TABLE "wa_threads" ADD CONSTRAINT "wa_threads_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "wa_threads_lead_uq" ON "wa_threads" USING btree ("tenant_id","lead_id");--> statement-breakpoint
CREATE INDEX "wa_threads_recent_idx" ON "wa_threads" USING btree ("tenant_id","last_message_at");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "wa_threads" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M29 security: FORCE RLS, tenant foreign key, same-tenant reference, invariants, grants.
ALTER TABLE "wa_threads" FORCE ROW LEVEL SECURITY;
ALTER TABLE "wa_threads" ADD CONSTRAINT "wa_threads_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
ALTER TABLE "wa_threads" ADD CONSTRAINT "wa_threads_lead_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "wa_threads" ADD CONSTRAINT "wa_threads_shape" CHECK (
  "last_direction" IN ('out', 'in')
  AND "unread" >= 0
  AND ("done_at" IS NULL OR "unread" = 0)
);
-- A message is a template, a free reply or a buyer's media; buyer messages are "received" and
-- never templates. (status is compared as text: the enum value is new in this migration.)
ALTER TABLE "messages" ADD CONSTRAINT "messages_inbox_shape" CHECK (
  "direction" IN ('out', 'in')
  AND "kind" IN ('template', 'text', 'media')
  AND ("kind" <> 'template' OR "template_name" IS NOT NULL)
  AND (("kind" = 'media') = ("media_type" IS NOT NULL))
  AND (("direction" = 'in') = ("status"::text = 'received'))
  AND ("direction" = 'out' OR "kind" <> 'template')
);
GRANT SELECT, INSERT, UPDATE, DELETE ON "wa_threads" TO homediza_app;
