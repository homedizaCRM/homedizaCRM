CREATE TYPE "public"."data_request_channel" AS ENUM('email', 'phone', 'in_person', 'letter', 'other');--> statement-breakpoint
CREATE TYPE "public"."data_request_kind" AS ENUM('access', 'correction', 'erasure');--> statement-breakpoint
CREATE TYPE "public"."data_request_status" AS ENUM('open', 'done', 'rejected');--> statement-breakpoint
CREATE TABLE "data_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" "data_request_kind" NOT NULL,
	"channel" "data_request_channel" NOT NULL,
	"status" "data_request_status" DEFAULT 'open' NOT NULL,
	"contact_id" uuid,
	"received_on" date NOT NULL,
	"due_on" date NOT NULL,
	"details" text,
	"resolution" text,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "data_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "data_requests_tenant_status_idx" ON "data_requests" USING btree ("tenant_id","status","due_on");--> statement-breakpoint
CREATE INDEX "data_requests_contact_idx" ON "data_requests" USING btree ("tenant_id","contact_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "data_requests" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());