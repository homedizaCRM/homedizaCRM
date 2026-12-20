/**
 * Sign-in only works on the site's own address (APP_URL): Better Auth refuses requests from any
 * other origin, and its cookies belong to that host. The sign-in pages on another address (such as
 * the *.vercel.app alias of a site with its own domain) therefore send the visitor to APP_URL.
 */
export const AUTH_PAGES = [
  "/sign-in",
  "/sign-up",
  "/forgot-password",
  "/reset-password",
  "/invite",
  "/mfa",
  "/onboarding",
] as const;

type Env = Record<string, string | undefined>;

/** The site's own origin, as the server sees it (APP_URL, or Vercel's production domain). */
export function canonicalOrigin(env: Env): string | null {
  const raw =
    env.APP_URL ||
    (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
  try {
    return raw ? new URL(raw).origin : null;
  } catch {
    return null;
  }
}

/** Where to send this request instead, or null to serve it. Deployed sites only. */
export function canonicalRedirect(env: Env, method: string, url: URL): string | null {
  if (!["demo", "staging", "production"].includes(env.APP_ENV ?? "")) return null;
  if (method !== "GET" && method !== "HEAD") return null;
  const isAuthPage = AUTH_PAGES.some((p) => url.pathname === p || url.pathname.startsWith(`${p}/`));
  if (!isAuthPage) return null;
  const origin = canonicalOrigin(env);
  if (!origin || origin === url.origin) return null;
  return `${origin}${url.pathname}${url.search}`;
}
