CREATE TYPE "public"."call_outcome" AS ENUM('interested', 'call_back', 'visit_planned', 'not_interested', 'no_answer', 'busy', 'switched_off', 'wrong_number');--> statement-breakpoint
CREATE TYPE "public"."call_status" AS ENUM('initiated', 'ringing', 'in_progress', 'completed', 'no_answer', 'busy', 'failed');--> statement-breakpoint
CREATE TYPE "public"."message_status" AS ENUM('queued', 'sending', 'sent', 'delivered', 'read', 'failed');--> statement-breakpoint
CREATE TYPE "public"."task_kind" AS ENUM('call', 'follow_up', 'whatsapp', 'meeting', 'documents', 'other');--> statement-breakpoint
CREATE TYPE "public"."task_priority" AS ENUM('normal', 'high');--> statement-breakpoint
CREATE TYPE "public"."template_category" AS ENUM('utility', 'marketing');--> statement-breakpoint
CREATE TYPE "public"."template_language" AS ENUM('en', 'hi', 'gu');--> statement-breakpoint
CREATE TYPE "public"."visit_interest" AS ENUM('hot', 'warm', 'cold', 'not_interested');--> statement-breakpoint
CREATE TYPE "public"."visit_status" AS ENUM('scheduled', 'confirmed', 'done', 'no_show', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."activity_kind" ADD VALUE 'task_added';--> statement-breakpoint
ALTER TYPE "public"."activity_kind" ADD VALUE 'task_done';--> statement-breakpoint
ALTER TYPE "public"."activity_kind" ADD VALUE 'visit_scheduled';--> statement-breakpoint
ALTER TYPE "public"."activity_kind" ADD VALUE 'visit_updated';--> statement-breakpoint
ALTER TYPE "public"."activity_kind" ADD VALUE 'call';--> statement-breakpoint
ALTER TYPE "public"."activity_kind" ADD VALUE 'whatsapp';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'task_assigned';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'visit_assigned';--> statement-breakpoint
CREATE TABLE "calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"via" text DEFAULT 'bridge' NOT NULL,
	"provider" text,
	"provider_call_id" text,
	"status" "call_status" DEFAULT 'initiated' NOT NULL,
	"outcome" "call_outcome",
	"duration_seconds" integer,
	"note" text,
	"recording_key" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calls" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "message_templates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"label" text NOT NULL,
	"language" "template_language" DEFAULT 'en' NOT NULL,
	"category" "template_category" DEFAULT 'utility' NOT NULL,
	"body" text NOT NULL,
	"variables" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "message_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"template_id" uuid,
	"template_name" text NOT NULL,
	"channel" text DEFAULT 'whatsapp' NOT NULL,
	"body_enc" text,
	"params_enc" text,
	"status" "message_status" DEFAULT 'queued' NOT NULL,
	"provider_message_id" text,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_by" uuid,
	"visit_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"read_at" timestamp with time zone,
	"failed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "site_visits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"project_id" uuid,
	"unit_id" uuid,
	"agent_id" uuid NOT NULL,
	"created_by" uuid,
	"scheduled_at" timestamp with time zone NOT NULL,
	"duration_minutes" integer DEFAULT 60 NOT NULL,
	"status" "visit_status" DEFAULT 'scheduled' NOT NULL,
	"pickup" boolean DEFAULT false NOT NULL,
	"pickup_address_enc" text,
	"pickup_at" timestamp with time zone,
	"pickup_note" text,
	"interest" "visit_interest",
	"feedback" text,
	"rating" smallint,
	"cancel_reason" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "site_visits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "smart_lists" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid,
	"name" text NOT NULL,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "smart_lists" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"assignee_id" uuid NOT NULL,
	"created_by" uuid,
	"kind" "task_kind" DEFAULT 'follow_up' NOT NULL,
	"priority" "task_priority" DEFAULT 'normal' NOT NULL,
	"title" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"done_at" timestamp with time zone,
	"done_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "phone_enc" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "wa_phone_number_id" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "wa_token_enc" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "wa_app_secret_enc" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "wa_hook_token_hash" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "wa_hook_token_enc" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "tel_provider" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "tel_account_sid" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "tel_subdomain" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "tel_api_key_enc" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "tel_api_token_enc" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "tel_caller_id" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "tel_hook_token_hash" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "tel_hook_token_enc" text;--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_visits" ADD CONSTRAINT "site_visits_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "calls_provider_id_uq" ON "calls" USING btree ("tenant_id","provider_call_id") WHERE provider_call_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "calls_lead_idx" ON "calls" USING btree ("tenant_id","lead_id","started_at");--> statement-breakpoint
CREATE INDEX "calls_user_idx" ON "calls" USING btree ("tenant_id","user_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "message_templates_name_uq" ON "message_templates" USING btree ("tenant_id","name","language");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_provider_id_uq" ON "messages" USING btree ("tenant_id","provider_message_id") WHERE provider_message_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "messages_lead_idx" ON "messages" USING btree ("tenant_id","lead_id","created_at");--> statement-breakpoint
CREATE INDEX "site_visits_agent_idx" ON "site_visits" USING btree ("tenant_id","agent_id","scheduled_at");--> statement-breakpoint
CREATE INDEX "site_visits_when_idx" ON "site_visits" USING btree ("tenant_id","scheduled_at");--> statement-breakpoint
CREATE INDEX "site_visits_lead_idx" ON "site_visits" USING btree ("tenant_id","lead_id");--> statement-breakpoint
CREATE INDEX "smart_lists_user_idx" ON "smart_lists" USING btree ("tenant_id","user_id");--> statement-breakpoint
CREATE INDEX "tasks_assignee_open_idx" ON "tasks" USING btree ("tenant_id","assignee_id","due_at") WHERE done_at IS NULL;--> statement-breakpoint
CREATE INDEX "tasks_lead_idx" ON "tasks" USING btree ("tenant_id","lead_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "calls" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "message_templates" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "messages" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "site_visits" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "smart_lists" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "tasks" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());