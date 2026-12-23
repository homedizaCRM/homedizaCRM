CREATE TABLE "call_queue_skips" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "call_queue_skips" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "queue_retry_minutes" integer DEFAULT 120 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "queue_max_tries" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "queue_quiet_days" integer DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE "call_queue_skips" ADD CONSTRAINT "call_queue_skips_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "call_queue_skips_uq" ON "call_queue_skips" USING btree ("tenant_id","lead_id","user_id");--> statement-breakpoint
CREATE INDEX "call_queue_skips_user_idx" ON "call_queue_skips" USING btree ("tenant_id","user_id","until");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "call_queue_skips" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- Hand-written (M44): FORCE RLS, the tenant FK, value checks and grants.
ALTER TABLE "call_queue_skips" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "call_queue_skips" ADD CONSTRAINT "call_queue_skips_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "call_queue_skips" ADD CONSTRAINT "call_queue_skips_reason" CHECK ("reason" IN ('later', 'tomorrow'));
--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_queue" CHECK (
  "queue_retry_minutes" BETWEEN 15 AND 1440
  AND "queue_max_tries" BETWEEN 1 AND 10
  AND "queue_quiet_days" BETWEEN 1 AND 90
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "call_queue_skips" TO homediza_app;
