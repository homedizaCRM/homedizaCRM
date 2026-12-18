-- M1 security: FORCE RLS, tenant foreign keys, least-privilege grants, append-only audit log.
-- FORCE makes RLS apply to the table owner too. The app role never owns tables and cannot bypass RLS.

-- 1. FORCE RLS on every tenant table ------------------------------------------------------------
ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant_settings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant_keys" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "memberships" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "teams" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "team_members" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "invites" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "role_grants" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "user_grants" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "audit_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "privacy_notices" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "developers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "projects" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 2. tenant_id -> tenants(id) ------------------------------------------------------------------
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "tenant_keys" ADD CONSTRAINT "tenant_keys_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "role_grants" ADD CONSTRAINT "role_grants_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "user_grants" ADD CONSTRAINT "user_grants_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id");
--> statement-breakpoint
ALTER TABLE "privacy_notices" ADD CONSTRAINT "privacy_notices_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "developers" ADD CONSTRAINT "developers_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;
--> statement-breakpoint

-- 3. Grants ------------------------------------------------------------------------------------
-- Identity tables: auth role only. The app role may read display columns of users, nothing else.
GRANT SELECT, INSERT, UPDATE, DELETE ON "users", "auth_sessions", "auth_accounts", "auth_verifications", "auth_rate_limits", "user_mfa" TO homediza_auth;
--> statement-breakpoint
GRANT SELECT, INSERT ON "platform_keys" TO homediza_auth;
--> statement-breakpoint
GRANT SELECT ("id", "name", "image") ON "users" TO homediza_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "rate_limits" TO homediza_app, homediza_auth;
--> statement-breakpoint
-- Tenant tables: app role, always under RLS.
GRANT SELECT, INSERT, UPDATE ON "tenants" TO homediza_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "tenant_keys" TO homediza_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "tenant_settings", "memberships", "teams", "team_members", "invites", "role_grants", "user_grants", "privacy_notices", "developers", "projects" TO homediza_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "audit_events" TO homediza_app;
--> statement-breakpoint

-- 4. Append-only, hash-chained audit log ----------------------------------------------------------
CREATE OR REPLACE FUNCTION audit_events_chain() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  prev text;
BEGIN
  -- Serialise inserts per tenant so the chain has no forks.
  PERFORM pg_advisory_xact_lock(hashtextextended('audit:' || NEW.tenant_id::text, 0));
  SELECT a.hash INTO prev FROM audit_events a
    WHERE a.tenant_id = NEW.tenant_id ORDER BY a.at DESC, a.seq DESC LIMIT 1;
  NEW.at := clock_timestamp();
  NEW.prev_hash := prev;
  NEW.hash := encode(sha256(convert_to(concat_ws('|',
      coalesce(prev, ''), NEW.id::text, NEW.tenant_id::text,
      to_char(NEW.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
      coalesce(NEW.actor_user_id::text, ''), NEW.actor_kind::text, NEW.action, NEW.entity_type,
      coalesce(NEW.entity_id, ''), coalesce(NEW.before::text, ''), coalesce(NEW.after::text, ''),
      coalesce(NEW.ip, ''), coalesce(NEW.user_agent, '')
    ), 'UTF8')), 'hex');
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER audit_events_chain BEFORE INSERT ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION audit_events_chain();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION audit_events_immutable() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only' USING ERRCODE = 'insufficient_privilege';
END $$;
--> statement-breakpoint
CREATE TRIGGER audit_events_no_change BEFORE UPDATE OR DELETE ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION audit_events_immutable();
--> statement-breakpoint
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON "audit_events"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_events_immutable();
