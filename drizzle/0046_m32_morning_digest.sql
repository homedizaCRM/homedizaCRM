CREATE TABLE "daily_digests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"status" text NOT NULL,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "daily_digests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "digest_email" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "digest_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "daily_digests_user_day_uq" ON "daily_digests" USING btree ("tenant_id","user_id","day");--> statement-breakpoint
CREATE INDEX "daily_digests_day_idx" ON "daily_digests" USING btree ("tenant_id","day");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "daily_digests" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M32 hand-written: FORCE RLS, firm and member keys, status list, grants.
ALTER TABLE "daily_digests" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "daily_digests" ADD CONSTRAINT "daily_digests_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "daily_digests" ADD CONSTRAINT "daily_digests_member_fk" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "memberships"("tenant_id", "user_id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "daily_digests" ADD CONSTRAINT "daily_digests_shape" CHECK (
  "status" IN ('sent', 'empty', 'off', 'no_email', 'failed')
  AND ("sent_at" IS NULL OR "status" = 'sent')
  AND jsonb_typeof("counts") = 'object'
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "daily_digests" TO homediza_app;
