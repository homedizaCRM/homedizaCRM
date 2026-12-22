ALTER TYPE "public"."activity_kind" ADD VALUE IF NOT EXISTS 'winback';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'winback';--> statement-breakpoint
CREATE TABLE "winbacks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"lost_at" timestamp with time zone NOT NULL,
	"decision" text NOT NULL,
	"quiet_until" timestamp with time zone,
	"decided_by" uuid NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "winbacks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "winback_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "winback_after_days" integer DEFAULT 90 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "winback_skip" text[] DEFAULT '{bought_elsewhere,not_interested}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "lost_reason_code" text;--> statement-breakpoint
ALTER TABLE "winbacks" ADD CONSTRAINT "winbacks_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "winbacks_lead_idx" ON "winbacks" USING btree ("tenant_id","lead_id","lost_at");--> statement-breakpoint
CREATE INDEX "winbacks_decided_idx" ON "winbacks" USING btree ("tenant_id","decision","decided_at");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "winbacks" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M36 hand-written: FORCE RLS, firm key, shapes, grants.
ALTER TABLE "winbacks" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "winbacks" ADD CONSTRAINT "winbacks_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "winbacks" ADD CONSTRAINT "winbacks_shape" CHECK (
  "decision" IN ('reopened', 'checked_in', 'snoozed', 'dropped')
  AND (("decision" IN ('checked_in', 'snoozed')) = ("quiet_until" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_lost_reason_code" CHECK (
  "lost_reason_code" IS NULL OR "lost_reason_code" IN
    ('budget', 'location', 'not_ready', 'loan', 'unreachable', 'bought_elsewhere', 'not_interested', 'other')
);
--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_winback" CHECK (
  "winback_after_days" BETWEEN 7 AND 365
  AND "winback_skip" <@ ARRAY['budget', 'location', 'not_ready', 'loan', 'unreachable', 'bought_elsewhere', 'not_interested', 'other']::text[]
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "winbacks" TO homediza_app;
