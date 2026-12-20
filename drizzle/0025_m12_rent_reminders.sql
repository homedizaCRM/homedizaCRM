ALTER TYPE "public"."notification_kind" ADD VALUE 'rent_due';--> statement-breakpoint
ALTER TABLE "leases" ADD COLUMN "rent_reminders" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "leases" ADD COLUMN "rent_due_day" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "leases" ADD COLUMN "rent_nudged_on" date;--> statement-breakpoint
ALTER TABLE "leases" ADD CONSTRAINT "leases_rent_due_day" CHECK ("rent_due_day" BETWEEN 1 AND 28);
