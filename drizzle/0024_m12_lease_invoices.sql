ALTER TABLE "invoices" ADD COLUMN "lease_id" uuid;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "lease_side" text;--> statement-breakpoint
CREATE INDEX "invoices_lease_idx" ON "invoices" USING btree ("tenant_id","lease_id");--> statement-breakpoint

-- M12: a lease invoice keeps its lease (an issued invoice is a statutory record); same tenant only.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_lease_id_same_tenant_fk" FOREIGN KEY ("tenant_id", "lease_id") REFERENCES "leases"("tenant_id", "id") ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_lease_side" CHECK (
  ("lease_id" IS NULL AND "lease_side" IS NULL)
  OR ("lease_id" IS NOT NULL AND "lease_side" IN ('owner', 'tenant') AND "booking_id" IS NULL)
);
