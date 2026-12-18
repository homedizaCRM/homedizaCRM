import { createHash } from "node:crypto";
import { isUuid } from "@/lib/uuid";

/** Invite links look like `<tenantId>.<secret>`. Only the SHA-256 of the secret is stored. */
export function parseInviteToken(token: string) {
  const [tenantId, secret] = token.split(".");
  if (!tenantId || !secret || !isUuid(tenantId) || !/^[A-Za-z0-9_-]{32,64}$/.test(secret))
    return null;
  return { tenantId, tokenHash: createHash("sha256").update(secret).digest("hex") };
}
