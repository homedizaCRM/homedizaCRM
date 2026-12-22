CREATE TYPE "public"."score_band" AS ENUM('hot', 'warm', 'cold');--> statement-breakpoint
ALTER TYPE "public"."notification_kind" ADD VALUE 'lead_cooled';--> statement-breakpoint
CREATE TABLE "lead_scores" (
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"score" smallint NOT NULL,
	"band" "score_band" NOT NULL,
	"factors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"hot_at" timestamp with time zone,
	"cooled_at" timestamp with time zone,
	"cooled_notified_at" timestamp with time zone,
	"scored_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lead_scores_tenant_id_lead_id_pk" PRIMARY KEY("tenant_id","lead_id")
);
--> statement-breakpoint
ALTER TABLE "lead_scores" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "lead_scores_band_idx" ON "lead_scores" USING btree ("tenant_id","band","score");--> statement-breakpoint
CREATE INDEX "lead_scores_scored_idx" ON "lead_scores" USING btree ("tenant_id","scored_at");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "lead_scores" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
-- M27 security: FORCE RLS, tenant foreign key, same-tenant lead reference, invariants, grants.
ALTER TABLE "lead_scores" FORCE ROW LEVEL SECURITY;
ALTER TABLE "lead_scores" ADD CONSTRAINT "lead_scores_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
-- A score belongs to a lead of the same firm and goes with it.
ALTER TABLE "lead_scores" ADD CONSTRAINT "lead_scores_lead_same_tenant_fk" FOREIGN KEY ("tenant_id", "lead_id") REFERENCES "leads"("tenant_id", "id") ON DELETE CASCADE;
ALTER TABLE "lead_scores" ADD CONSTRAINT "lead_scores_shape" CHECK (
  "score" BETWEEN 0 AND 100
  AND jsonb_typeof("factors") = 'array'
  AND jsonb_array_length("factors") <= 30
);
GRANT SELECT, INSERT, UPDATE, DELETE ON "lead_scores" TO homediza_app;
