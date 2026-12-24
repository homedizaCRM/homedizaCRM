CREATE TYPE "public"."expense_category" AS ENUM('rent', 'salaries', 'office', 'utilities', 'travel', 'marketing', 'software', 'professional', 'taxes', 'other');--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"spent_on" date NOT NULL,
	"category" "expense_category" NOT NULL,
	"amount_paise" bigint NOT NULL,
	"gst_paise" bigint DEFAULT 0 NOT NULL,
	"paid_to" text,
	"note" text,
	"mode" "payment_mode" DEFAULT 'neft' NOT NULL,
	"reference" text,
	"project_id" uuid,
	"recurring" boolean DEFAULT false NOT NULL,
	"copied_from_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "expenses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_copied_from_id_expenses_id_fk" FOREIGN KEY ("copied_from_id") REFERENCES "public"."expenses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "expenses_spent_idx" ON "expenses" USING btree ("tenant_id","spent_on");--> statement-breakpoint
CREATE INDEX "expenses_project_idx" ON "expenses" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "expenses_copied_from_uq" ON "expenses" USING btree ("tenant_id","copied_from_id") WHERE copied_from_id IS NOT NULL;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "expenses" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- Hand-written (M47): FORCE RLS, tenant FK, shape checks, grants.
ALTER TABLE "expenses" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_shape" CHECK (
  "amount_paise" > 0
  AND "gst_paise" >= 0 AND "gst_paise" <= "amount_paise"
  AND ("paid_to" IS NULL OR length("paid_to") <= 120)
  AND ("note" IS NULL OR length("note") <= 500)
  AND ("reference" IS NULL OR length("reference") <= 40)
  AND ("copied_from_id" IS NULL OR "copied_from_id" <> "id")
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "expenses" TO homediza_app;
