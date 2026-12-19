CREATE TYPE "public"."loan_status" AS ENUM('applied', 'sanctioned', 'disbursed');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'booking_tentative';--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'visit_feedback';--> statement-breakpoint
ALTER TYPE "public"."booking_stage" ADD VALUE 'tentative' BEFORE 'booked';--> statement-breakpoint
ALTER TYPE "public"."custom_field_type" ADD VALUE 'file';--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "field_key" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "agreement_on" date;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "possession_on" date;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "loan_bank" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "loan_amount_paise" bigint;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "loan_status" "loan_status";--> statement-breakpoint
-- Hand-written: the tables keep their existing RLS, FORCE and grants; new columns get sane checks.
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_loan_amount_nonneg" CHECK ("loan_amount_paise" IS NULL OR "loan_amount_paise" >= 0);--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_field_key_shape" CHECK ("field_key" IS NULL OR "field_key" ~ '^[a-z][a-z0-9_]{1,39}$');
