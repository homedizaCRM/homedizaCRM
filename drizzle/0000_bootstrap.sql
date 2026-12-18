-- Request-scoped tenant and user. Set with set_config(..., true) inside a transaction by withTenant().
-- NULLIF guards against the empty string a reset custom GUC returns, so unset means NULL and every
-- tenant policy matches nothing (fail closed). These functions read no tables.
CREATE OR REPLACE FUNCTION app_current_tenant() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_current_user() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_current_tenant() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_current_user() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_current_tenant() TO homediza_app, homediza_auth;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_current_user() TO homediza_app, homediza_auth;
