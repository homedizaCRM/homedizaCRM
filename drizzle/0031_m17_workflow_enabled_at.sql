-- M17: when a workflow was last switched on (sweep triggers react only after it); test runs do not block the one-waiting-run rule. Existing enabled workflows count as switched on at their last change.
DROP INDEX "workflow_runs_waiting_uq";--> statement-breakpoint
ALTER TABLE "workflows" ADD COLUMN "enabled_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_runs_waiting_uq" ON "workflow_runs" USING btree ("workflow_id","lead_id") WHERE status = 'waiting' AND NOT test;--> statement-breakpoint
UPDATE "workflows" SET "enabled_at" = "updated_at" WHERE "enabled" AND "enabled_at" IS NULL;
