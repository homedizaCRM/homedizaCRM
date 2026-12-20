-- M15 developer mandates: notification kinds for the ending reminders. No new table, no new grants.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'mandate_ending';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'mandate_ended';
