ALTER TYPE "public"."unit_status" ADD VALUE 'rented';--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "owner_since" timestamp with time zone;--> statement-breakpoint
-- Hand-written: the tables keep their existing RLS, FORCE and grants.
-- A listing's owner is a contact of the same firm; removing the contact leaves the listing ownerless.
ALTER TABLE "units" ADD CONSTRAINT "units_owner_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "owner_id") REFERENCES "contacts"("tenant_id", "id") ON DELETE SET NULL ("owner_id");--> statement-breakpoint
CREATE INDEX "units_owner_idx" ON "units" ("tenant_id", "owner_id") WHERE "owner_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "contacts_owner_idx" ON "contacts" ("tenant_id", "owner_since") WHERE "owner_since" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_rent_nonneg" CHECK ("rent_paise" IS NULL OR "rent_paise" >= 0);--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_deposit_nonneg" CHECK ("deposit_paise" IS NULL OR "deposit_paise" >= 0);--> statement-breakpoint
ALTER TABLE "units" ADD CONSTRAINT "units_maintenance_nonneg" CHECK ("maintenance_paise" IS NULL OR "maintenance_paise" >= 0);
