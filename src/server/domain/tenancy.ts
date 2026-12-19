import "server-only";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { record, type AuditActor, type AuditEvent } from "@/server/audit";
import { createTenantKey, encryptField } from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import { memberships, privacyNotices, tenantSettings, tenants } from "@/server/db/schema";
import { listMyTenants } from "@/server/context";
import { scheduleTenantJobs } from "@/server/jobs/boss";
import { ensureSubscription } from "@/server/billing/store";
import { slugify } from "@/lib/slug";
import { uuidv7 } from "@/lib/uuid";

export const DEFAULT_PRIVACY_NOTICE = `We collect your name, phone number, email and property preferences so that our team can help you find a home and keep you updated about projects you asked about. We keep this data only as long as needed for that purpose or as the law requires. You can ask us to see, correct or delete your data, or withdraw consent, at any time by contacting us. We do not sell your data.`;

export const MEMBER_EMAIL = { table: "memberships", column: "email" } as const;

export async function encryptMemberEmail(tx: Tx, tenantId: string, email: string) {
  return encryptField(tx, tenantId, MEMBER_EMAIL, email.trim().toLowerCase());
}

/** Create a firm with its owner. Everything happens in one transaction bound to the new tenant. */
export async function createTenantWithOwner(input: {
  name: string;
  city: string;
  owner: { userId: string; email: string };
  meta: {
    ip: string | null;
    userAgent: string | null;
    requestId: string;
    sessionId: string | null;
  };
  tenantId?: string;
  slug?: string;
}) {
  const tenantId = input.tenantId ?? uuidv7();
  const slug = input.slug ?? `${slugify(input.name) || "firm"}-${randomBytes(3).toString("hex")}`;
  await withTenant({ tenantId, userId: input.owner.userId }, async (tx) => {
    await tx.insert(tenants).values({ id: tenantId, slug, name: input.name, kind: "broker" });
    await tx.insert(tenantSettings).values({ tenantId, legalName: input.name, city: input.city });
    await createTenantKey(tx, tenantId);
    // Every new firm starts on a 14-day free trial.
    await ensureSubscription(tx, tenantId);
    const membershipId = uuidv7();
    await tx.insert(memberships).values({
      id: membershipId,
      tenantId,
      userId: input.owner.userId,
      role: "owner",
      emailEnc: await encryptMemberEmail(tx, tenantId, input.owner.email),
    });
    await tx.insert(privacyNotices).values({
      tenantId,
      version: 1,
      body: DEFAULT_PRIVACY_NOTICE,
      publishedAt: new Date(),
      createdBy: input.owner.userId,
    });
    const actor: AuditActor = {
      tenantId,
      userId: input.owner.userId,
      kind: "user",
      ip: input.meta.ip,
      userAgent: input.meta.userAgent,
      requestId: input.meta.requestId,
      deviceId: input.meta.sessionId,
    };
    await record(tx, actor, {
      action: "tenant.create",
      entityType: "tenant",
      entityId: tenantId,
      after: { name: input.name, city: input.city, slug },
    });
    await record(tx, actor, {
      action: "member.add",
      entityType: "membership",
      entityId: membershipId,
      after: { role: "owner", userId: input.owner.userId },
    });
  });
  await scheduleTenantJobs(tenantId);
  return { tenantId, slug };
}

/** Write an identity event (sign-in, 2FA, device sign-out) to the audit log of every firm the user is in. */
export async function auditForUser(
  userId: string,
  meta: {
    ip: string | null;
    userAgent: string | null;
    requestId?: string | null;
    sessionId?: string | null;
  },
  event: AuditEvent,
) {
  const mine = await listMyTenants(userId);
  for (const t of mine) {
    await withTenant({ tenantId: t.id, userId }, (tx) =>
      record(
        tx,
        {
          tenantId: t.id,
          userId,
          kind: "user",
          ip: meta.ip,
          userAgent: meta.userAgent,
          requestId: meta.requestId ?? null,
          deviceId: meta.sessionId ?? null,
        },
        event,
      ),
    );
  }
}

export async function tenantName(tx: Tx, tenantId: string) {
  const r = await tx
    .select({ name: tenants.name })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  return r[0]?.name ?? "";
}
