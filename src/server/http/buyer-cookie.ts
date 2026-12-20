import "server-only";
import { cookies } from "next/headers";
import { env } from "@/server/env";
import { BUYER_COOKIE, BUYER_COOKIE_PATH, SESSION_HOURS } from "@/lib/buyer-portal";

/**
 * The buyer page's session cookie: HttpOnly, SameSite=Lax, only sent to /b/..., and with the
 * `__Secure-` prefix (Secure) whenever the app runs on https. It holds `<sessionId>.<secret>`;
 * the server keeps only a keyed hash of the secret.
 */
export function buyerCookieName() {
  return env().APP_URL.startsWith("https://") ? `__Secure-${BUYER_COOKIE}` : BUYER_COOKIE;
}

/** The cookie jar of the current request, or null outside one (tests calling actions directly). */
async function jar() {
  try {
    return await cookies();
  } catch {
    return null;
  }
}

export async function setBuyerCookie(value: string) {
  const j = await jar();
  j?.set(buyerCookieName(), value, {
    httpOnly: true,
    secure: env().APP_URL.startsWith("https://"),
    sameSite: "lax",
    path: BUYER_COOKIE_PATH,
    maxAge: SESSION_HOURS * 3600,
  });
}

export async function readBuyerCookie(): Promise<string | null> {
  return (await jar())?.get(buyerCookieName())?.value ?? null;
}

export async function clearBuyerCookie() {
  (await jar())?.delete({ name: buyerCookieName(), path: BUYER_COOKIE_PATH });
}
