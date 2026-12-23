CREATE TABLE "price_alert_recipients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"alert_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"message_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "price_alert_recipients" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "price_alerts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"headline" text NOT NULL,
	"effective_on" date,
	"template_id" uuid NOT NULL,
	"sent_by" uuid NOT NULL,
	"sent_count" integer DEFAULT 0 NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "price_alerts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "unit_price_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"project_id" uuid,
	"kind" text NOT NULL,
	"old_paise" bigint,
	"new_paise" bigint,
	"source" text NOT NULL,
	"changed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "unit_price_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "price_alert_recipients" ADD CONSTRAINT "price_alert_recipients_alert_id_price_alerts_id_fk" FOREIGN KEY ("alert_id") REFERENCES "public"."price_alerts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_alert_recipients" ADD CONSTRAINT "price_alert_recipients_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_alerts" ADD CONSTRAINT "price_alerts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_price_events" ADD CONSTRAINT "unit_price_events_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_price_events" ADD CONSTRAINT "unit_price_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "price_alert_recipients_uq" ON "price_alert_recipients" USING btree ("tenant_id","alert_id","lead_id");--> statement-breakpoint
CREATE INDEX "price_alert_recipients_lead_idx" ON "price_alert_recipients" USING btree ("tenant_id","lead_id","project_id","created_at");--> statement-breakpoint
CREATE INDEX "price_alerts_project_idx" ON "price_alerts" USING btree ("tenant_id","project_id","created_at");--> statement-breakpoint
CREATE INDEX "unit_price_events_project_idx" ON "unit_price_events" USING btree ("tenant_id","project_id","created_at");--> statement-breakpoint
CREATE INDEX "unit_price_events_unit_idx" ON "unit_price_events" USING btree ("tenant_id","unit_id","created_at");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "price_alert_recipients" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "price_alerts" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "unit_price_events" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());-- M37 hand-written: FORCE RLS, firm keys, shapes, grants.
ALTER TABLE "unit_price_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "price_alerts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "price_alert_recipients" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "unit_price_events" ADD CONSTRAINT "unit_price_events_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "price_alerts" ADD CONSTRAINT "price_alerts_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "price_alert_recipients" ADD CONSTRAINT "price_alert_recipients_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "unit_price_events" ADD CONSTRAINT "unit_price_events_shape" CHECK (
  "kind" IN ('added', 'changed')
  AND "source" IN ('edit', 'sheet', 'import')
  AND ("kind" = 'added' OR ("old_paise" IS NOT NULL AND "new_paise" IS NOT NULL AND "old_paise" <> "new_paise"))
);
--> statement-breakpoint
ALTER TABLE "price_alerts" ADD CONSTRAINT "price_alerts_shape" CHECK (
  "kind" IN ('price_down', 'new_units', 'rise_coming', 'price_up')
  AND char_length("headline") BETWEEN 1 AND 140
  AND (("kind" = 'rise_coming') = ("effective_on" IS NOT NULL))
  AND "sent_count" >= 0 AND "skipped_count" >= 0
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "unit_price_events" TO homediza_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "price_alerts" TO homediza_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "price_alert_recipients" TO homediza_app;
