-- M14 failed-message alerts: one more notification kind. No new table, no new grants.
ALTER TYPE "public"."notification_kind" ADD VALUE IF NOT EXISTS 'message_failed';
