CREATE TABLE "buyer_portal_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "buyer_portal_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "buyer_portal_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"token_enc" text NOT NULL,
	"created_by" uuid NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"failed_checks" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_opened_at" timestamp with time zone,
	"sign_in_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "buyer_portal_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "buyer_portal_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"secret_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "buyer_portal_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "buyer_portal_check" text DEFAULT 'phone_digits' NOT NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "shared_with_buyer" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "buyer_portal_codes_link_idx" ON "buyer_portal_codes" USING btree ("tenant_id","link_id");--> statement-breakpoint
CREATE INDEX "buyer_portal_links_booking_idx" ON "buyer_portal_links" USING btree ("tenant_id","booking_id");--> statement-breakpoint
CREATE INDEX "buyer_portal_sessions_link_idx" ON "buyer_portal_sessions" USING btree ("tenant_id","link_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "buyer_portal_codes" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "buyer_portal_links" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "buyer_portal_sessions" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M20 security: FORCE RLS, tenant foreign keys, same-tenant references, invariants, grants.
ALTER TABLE "buyer_portal_links" FORCE ROW LEVEL SECURITY;
ALTER TABLE "buyer_portal_codes" FORCE ROW LEVEL SECURITY;
ALTER TABLE "buyer_portal_sessions" FORCE ROW LEVEL SECURITY;
ALTER TABLE "buyer_portal_links" ADD CONSTRAINT "buyer_portal_links_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
ALTER TABLE "buyer_portal_codes" ADD CONSTRAINT "buyer_portal_codes_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
ALTER TABLE "buyer_portal_sessions" ADD CONSTRAINT "buyer_portal_sessions_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
CREATE UNIQUE INDEX "buyer_portal_links_tenant_id_uq" ON "buyer_portal_links" ("tenant_id", "id");
-- A link goes with its booking; codes and sessions go with their link.
ALTER TABLE "buyer_portal_links" ADD CONSTRAINT "buyer_portal_links_booking_same_tenant_fk" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "bookings"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "buyer_portal_codes" ADD CONSTRAINT "buyer_portal_codes_link_same_tenant_fk" FOREIGN KEY ("tenant_id", "link_id") REFERENCES "buyer_portal_links"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "buyer_portal_sessions" ADD CONSTRAINT "buyer_portal_sessions_link_same_tenant_fk" FOREIGN KEY ("tenant_id", "link_id") REFERENCES "buyer_portal_links"("tenant_id", "id") ON DELETE CASCADE;
-- One live link per booking; tokens are unique within a firm.
CREATE UNIQUE INDEX "buyer_portal_links_live_uq" ON "buyer_portal_links" ("tenant_id", "booking_id") WHERE "revoked_at" IS NULL;
CREATE UNIQUE INDEX "buyer_portal_links_token_uq" ON "buyer_portal_links" ("tenant_id", "token_hash");
CREATE UNIQUE INDEX "buyer_portal_sessions_secret_uq" ON "buyer_portal_sessions" ("tenant_id", "secret_hash");
ALTER TABLE "buyer_portal_links" ADD CONSTRAINT "buyer_portal_links_shape" CHECK (
  "failed_checks" BETWEEN 0 AND 100
  AND "sign_in_count" >= 0
  AND ("revoked_at" IS NULL) = ("revoked_by" IS NULL)
);
ALTER TABLE "buyer_portal_codes" ADD CONSTRAINT "buyer_portal_codes_shape" CHECK ("expires_at" > "created_at");
ALTER TABLE "buyer_portal_sessions" ADD CONSTRAINT "buyer_portal_sessions_shape" CHECK ("expires_at" > "created_at");
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_buyer_portal_check" CHECK ("buyer_portal_check" IN ('phone_digits', 'email_code'));
GRANT SELECT, INSERT, UPDATE, DELETE ON "buyer_portal_links" TO homediza_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "buyer_portal_codes" TO homediza_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "buyer_portal_sessions" TO homediza_app;
