CREATE TYPE "public"."hold_request_status" AS ENUM('pending', 'approved', 'declined');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'hold_request';--> statement-breakpoint
CREATE TABLE "inventory_shares" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"partner_name" text NOT NULL,
	"token_hash" text NOT NULL,
	"token_enc" text NOT NULL,
	"show_prices" boolean DEFAULT true NOT NULL,
	"allow_holds" boolean DEFAULT true NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"view_count" integer DEFAULT 0 NOT NULL,
	"last_viewed_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_shares" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "partner_hold_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"share_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"requester_name" text NOT NULL,
	"requester_firm" text NOT NULL,
	"hours" integer NOT NULL,
	"note" text,
	"status" "hold_request_status" DEFAULT 'pending' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decline_reason" text,
	"hold_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "partner_hold_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "partner_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"label" text NOT NULL,
	"token_enc" text NOT NULL,
	"token_hash" text NOT NULL,
	"added_by" uuid NOT NULL,
	"last_opened_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "partner_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_shares_token_uq" ON "inventory_shares" USING btree ("tenant_id","token_hash");--> statement-breakpoint
CREATE INDEX "inventory_shares_project_idx" ON "inventory_shares" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE INDEX "partner_hold_requests_share_idx" ON "partner_hold_requests" USING btree ("tenant_id","share_id","created_at");--> statement-breakpoint
CREATE INDEX "partner_hold_requests_pending_idx" ON "partner_hold_requests" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "partner_links_token_uq" ON "partner_links" USING btree ("tenant_id","token_hash");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inventory_shares" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "partner_hold_requests" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "partner_links" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M18 security: FORCE RLS, tenant foreign keys, same-tenant references, invariants, grants.
ALTER TABLE "inventory_shares" FORCE ROW LEVEL SECURITY;
ALTER TABLE "partner_hold_requests" FORCE ROW LEVEL SECURITY;
ALTER TABLE "partner_links" FORCE ROW LEVEL SECURITY;
ALTER TABLE "inventory_shares" ADD CONSTRAINT "inventory_shares_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
ALTER TABLE "partner_hold_requests" ADD CONSTRAINT "partner_hold_requests_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
ALTER TABLE "partner_links" ADD CONSTRAINT "partner_links_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
CREATE UNIQUE INDEX "inventory_shares_tenant_id_uq" ON "inventory_shares" ("tenant_id", "id");
-- A link shares a project of the same firm and goes with it; requests go with their link and flat.
ALTER TABLE "inventory_shares" ADD CONSTRAINT "inventory_shares_project_same_tenant_fk" FOREIGN KEY ("tenant_id", "project_id") REFERENCES "projects"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "partner_hold_requests" ADD CONSTRAINT "partner_hold_requests_share_same_tenant_fk" FOREIGN KEY ("tenant_id", "share_id") REFERENCES "inventory_shares"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "partner_hold_requests" ADD CONSTRAINT "partner_hold_requests_unit_same_tenant_fk" FOREIGN KEY ("tenant_id", "unit_id") REFERENCES "units"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "inventory_shares" ADD CONSTRAINT "inventory_shares_shape" CHECK (
  length("partner_name") BETWEEN 1 AND 120 AND "expires_at" > "created_at"
);
ALTER TABLE "partner_hold_requests" ADD CONSTRAINT "partner_hold_requests_shape" CHECK (
  "hours" BETWEEN 1 AND 168
  AND length("requester_name") BETWEEN 1 AND 120
  AND length("requester_firm") BETWEEN 1 AND 160
  AND ("status" = 'pending') = ("decided_at" IS NULL)
);
ALTER TABLE "partner_links" ADD CONSTRAINT "partner_links_shape" CHECK (length("label") BETWEEN 1 AND 120);
-- One request waiting per flat and link.
CREATE UNIQUE INDEX "partner_hold_requests_pending_uq" ON "partner_hold_requests" ("tenant_id", "share_id", "unit_id") WHERE "status" = 'pending';
GRANT SELECT, INSERT, UPDATE, DELETE ON "inventory_shares" TO homediza_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "partner_hold_requests" TO homediza_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "partner_links" TO homediza_app;
