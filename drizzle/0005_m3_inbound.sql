CREATE TYPE "public"."inbound_channel" AS ENUM('web_form', 'google_ads', 'meta', 'portal_email', 'missed_call', 'webhook');--> statement-breakpoint
CREATE TYPE "public"."inbound_status" AS ENUM('received', 'created', 're_enquiry', 'invalid', 'failed', 'test');--> statement-breakpoint
CREATE TYPE "public"."notification_kind" AS ENUM('lead_assigned', 'sla_breach', 're_enquiry');--> statement-breakpoint
CREATE TYPE "public"."routing_strategy" AS ENUM('round_robin', 'single');--> statement-breakpoint
ALTER TYPE "public"."activity_kind" ADD VALUE 'inbound';--> statement-breakpoint
ALTER TYPE "public"."activity_kind" ADD VALUE 're_enquiry';--> statement-breakpoint
ALTER TYPE "public"."lead_source" ADD VALUE 'missed_call' BEFORE 'other';--> statement-breakpoint
CREATE TABLE "inbound_leads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"channel" "inbound_channel" NOT NULL,
	"external_id" text,
	"payload_enc" text NOT NULL,
	"status" "inbound_status" DEFAULT 'received' NOT NULL,
	"error" text,
	"lead_id" uuid,
	"attempts" integer DEFAULT 0 NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "inbound_leads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inbound_sources" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"channel" "inbound_channel" NOT NULL,
	"name" text NOT NULL,
	"token_enc" text NOT NULL,
	"token_hash" text NOT NULL,
	"app_secret_enc" text,
	"page_token_enc" text,
	"lead_source" "lead_source" DEFAULT 'other' NOT NULL,
	"sub_source" text,
	"project_id" uuid,
	"form" jsonb,
	"active" boolean DEFAULT true NOT NULL,
	"last_received_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inbound_sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "notification_kind" NOT NULL,
	"lead_id" uuid,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "routing_rules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"match" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"strategy" "routing_strategy" DEFAULT 'round_robin' NOT NULL,
	"assignee_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"team_id" uuid,
	"cursor" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "routing_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "routing_sticky_owner" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "routing_fallback_owner_id" uuid;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "first_response_minutes" integer DEFAULT 15 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "workday_start_minute" integer DEFAULT 540 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "workday_end_minute" integer DEFAULT 1260 NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "sla_breached_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "inbound_leads" ADD CONSTRAINT "inbound_leads_source_id_inbound_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."inbound_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_leads" ADD CONSTRAINT "inbound_leads_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_sources" ADD CONSTRAINT "inbound_sources_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbound_leads_tenant_received_idx" ON "inbound_leads" USING btree ("tenant_id","received_at");--> statement-breakpoint
CREATE INDEX "inbound_leads_status_idx" ON "inbound_leads" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_leads_external_uq" ON "inbound_leads" USING btree ("tenant_id","source_id","external_id") WHERE external_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_sources_token_uq" ON "inbound_sources" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "notifications_user_idx" ON "notifications" USING btree ("tenant_id","user_id","created_at");--> statement-breakpoint
CREATE INDEX "routing_rules_tenant_pos_idx" ON "routing_rules" USING btree ("tenant_id","position");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inbound_leads" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inbound_sources" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "notifications" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "routing_rules" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());