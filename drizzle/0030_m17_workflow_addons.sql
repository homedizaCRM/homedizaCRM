-- M17 workflow add-ons: sweep triggers, the subject a run is about, and test runs. No new table.
ALTER TYPE "public"."workflow_trigger" ADD VALUE IF NOT EXISTS 'lead_idle';--> statement-breakpoint
ALTER TYPE "public"."workflow_trigger" ADD VALUE IF NOT EXISTS 'task_overdue';--> statement-breakpoint
ALTER TYPE "public"."workflow_trigger" ADD VALUE IF NOT EXISTS 'payment_due';--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "subject_id" uuid;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "test" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "workflow_runs_subject_idx" ON "workflow_runs" USING btree ("tenant_id","workflow_id","subject_id");