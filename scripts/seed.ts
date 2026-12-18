/**
 * Seeds the fictional "Sabarmati Realty" broker firm in Ahmedabad.
 * Runs entirely through the app and auth roles (RLS applies), like the app itself.
 *   pnpm db:seed
 */
import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { record, type AuditActor } from "@/server/audit";
import { auth } from "@/server/auth";
import { emailHash, encryptField, encryptPlatform } from "@/server/crypto";
import { authDb, closePools, withTenant } from "@/server/db/client";
import {
  developers,
  invites,
  memberships,
  projects,
  teamMembers,
  teams,
  tenantSettings,
  tenants,
  userMfa,
} from "@/server/db/schema";
import { createTenantWithOwner, encryptMemberEmail } from "@/server/domain/tenancy";
import type { Role } from "@/server/policy/permissions";
import { stopJobs } from "@/server/jobs/boss";
import { uuidv7 } from "@/lib/uuid";
import {
  SEED_DEVELOPERS,
  SEED_PROJECTS,
  SEED_TENANT_ID,
  SEED_TENANT_SLUG,
  SEED_DEV_PASSWORD,
  SEED_TOTP_SECRET,
  SEED_USERS,
  type SeedUserKey,
} from "./seed-data";

if (!["development", "test", "demo"].includes(process.env.APP_ENV ?? "")) {
  console.error("Refusing to seed sample data outside APP_ENV=development, test or demo.");
  process.exit(1);
}

// Deployed demos must not use the password that is in this repository. Without SEED_PASSWORD a
// demo's sample users get no password (set one later by re-running with it, or by password reset).
const seedPassword =
  process.env.APP_ENV === "demo"
    ? process.env.SEED_PASSWORD || null
    : process.env.SEED_PASSWORD || SEED_DEV_PASSWORD;
if (
  seedPassword &&
  (seedPassword.length < 10 ||
    (process.env.APP_ENV === "demo" && seedPassword === SEED_DEV_PASSWORD))
) {
  console.error(
    "SEED_PASSWORD must have at least 10 characters and differ from the development password.",
  );
  process.exit(1);
}
if (!seedPassword) console.warn("SEED_PASSWORD is not set: sample users get no password.");

async function maybeSetPassword(userId: string) {
  if (seedPassword) await setPassword(userId, seedPassword);
}

const meta = { ip: null, userAgent: "seed", requestId: "seed", sessionId: null };

async function ensureUser(email: string, name: string): Promise<string> {
  const ctx = await auth().$context;
  const found = await ctx.internalAdapter.findUserByEmail(email);
  if (found) return found.user.id;
  const u = await ctx.internalAdapter.createUser(
    { email, name, emailVerified: true },
    { method: "admin" },
  );
  return u.id;
}

/** Give a sample user an email + password login (or reset it to the seed password). */
async function setPassword(userId: string, password: string) {
  const ctx = await auth().$context;
  const hash = await ctx.password.hash(password);
  const accounts = await ctx.internalAdapter.findAccounts(userId);
  if (accounts.some((a) => a.providerId === "credential"))
    await ctx.internalAdapter.updatePassword(userId, hash);
  else
    await ctx.internalAdapter.linkAccount({
      userId,
      providerId: "credential",
      accountId: userId,
      password: hash,
    });
}

async function enrolTotp(userId: string) {
  const enc = await encryptPlatform({ table: "user_mfa", column: "totp_secret" }, SEED_TOTP_SECRET);
  await authDb()
    .insert(userMfa)
    .values({ userId, totpSecretEnc: enc, enabledAt: new Date(), backupCodeHashes: [] })
    .onConflictDoUpdate({
      target: userMfa.userId,
      set: { totpSecretEnc: enc, enabledAt: new Date(), lastUsedStep: null },
    });
}

async function main() {
  const exists = await withTenant({ tenantId: SEED_TENANT_ID }, (tx) =>
    tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.id, SEED_TENANT_ID)).limit(1),
  );
  if (exists[0]) {
    for (const u of SEED_USERS) await maybeSetPassword(await ensureUser(u.email, u.name));
    console.log(
      `Sabarmati Realty is already seeded${seedPassword ? "; sample user passwords are set" : ""}.`,
    );
    return;
  }

  const ids = {} as Record<SeedUserKey, string>;
  for (const u of SEED_USERS) {
    ids[u.key] = await ensureUser(u.email, u.name);
    await maybeSetPassword(ids[u.key]);
    if (u.mfa) await enrolTotp(ids[u.key]);
  }

  const owner = SEED_USERS[0];
  await createTenantWithOwner({
    tenantId: SEED_TENANT_ID,
    slug: SEED_TENANT_SLUG,
    name: "Sabarmati Realty",
    city: "Ahmedabad",
    owner: { userId: ids.owner, email: owner.email },
    meta,
  });

  await withTenant({ tenantId: SEED_TENANT_ID, userId: ids.owner }, async (tx) => {
    const tenantId = SEED_TENANT_ID;
    const actor: AuditActor = {
      tenantId,
      userId: null,
      kind: "system",
      requestId: "seed",
      userAgent: "seed",
    };

    await tx
      .update(tenantSettings)
      .set({
        legalName: "Sabarmati Realty LLP",
        gstin: "24AAPFS6127Q1ZK",
        stateCode: "24",
        address: "4th Floor, Riverside Arcade, Motera Stadium Road, Ahmedabad 380005",
        reraAgentNumber: "AG/GJ/AHMEDABAD/AUDA/AA01842/2026",
      })
      .where(eq(tenantSettings.tenantId, tenantId));
    await record(tx, actor, {
      action: "settings.update",
      entityType: "tenant_settings",
      entityId: tenantId,
      after: { legalName: "Sabarmati Realty LLP" },
    });

    for (const u of SEED_USERS.slice(1)) {
      const id = uuidv7();
      await tx.insert(memberships).values({
        id,
        tenantId,
        userId: ids[u.key],
        role: u.role as Role,
        emailEnc: await encryptMemberEmail(tx, tenantId, u.email),
      });
      await record(tx, actor, {
        action: "member.add",
        entityType: "membership",
        entityId: id,
        after: { role: u.role, userId: ids[u.key] },
      });
    }

    const teamDefs = [
      { name: "Motera & Koteshwar", manager: "manager", members: ["agent", "telecaller"] },
      { name: "Chandkheda", manager: "manager", members: ["agent2"] },
    ] as const;
    for (const t of teamDefs) {
      const teamId = uuidv7();
      await tx
        .insert(teams)
        .values({ id: teamId, tenantId, name: t.name, managerUserId: ids[t.manager] });
      for (const m of [t.manager, ...t.members])
        await tx.insert(teamMembers).values({ tenantId, teamId, userId: ids[m] });
      await record(tx, actor, {
        action: "team.create",
        entityType: "team",
        entityId: teamId,
        after: { name: t.name },
      });
    }

    const devIds: Record<string, string> = {};
    for (const d of SEED_DEVELOPERS) {
      const id = uuidv7();
      devIds[d.key] = id;
      await tx.insert(developers).values({
        id,
        tenantId,
        name: d.name,
        gstin: d.gstin,
        stateCode: "24",
        website: d.website,
      });
      await record(tx, actor, {
        action: "developer.create",
        entityType: "developer",
        entityId: id,
        after: { name: d.name },
      });
    }

    for (const p of SEED_PROJECTS) {
      const id = uuidv7();
      await tx.insert(projects).values({
        id,
        tenantId,
        developerId: devIds[p.developer],
        name: p.name,
        locality: p.locality,
        city: "Ahmedabad",
        reraNumber: p.rera,
        status: p.status,
        propertyType: p.type,
        bhkOptions: [...p.bhk],
        minPricePaise: p.min,
        maxPricePaise: p.max,
        possessionDate: p.possession,
        lat: p.lat,
        lng: p.lng,
      });
      await record(tx, actor, {
        action: "project.create",
        entityType: "project",
        entityId: id,
        after: { name: p.name, locality: p.locality },
      });
    }

    // One pending invite so the Members screen shows the invites list.
    const invitee = "newagent@sabarmati.example.com";
    const inviteId = uuidv7();
    await tx.insert(invites).values({
      id: inviteId,
      tenantId,
      emailEnc: await encryptField(tx, tenantId, { table: "invites", column: "email" }, invitee),
      emailHash: emailHash(tenantId, invitee),
      role: "sales_agent",
      tokenHash: createHash("sha256").update(randomBytes(32)).digest("hex"),
      invitedBy: ids.owner,
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
    });
    await record(
      tx,
      { ...actor, userId: ids.owner, kind: "user" },
      {
        action: "member.invite",
        entityType: "invite",
        entityId: inviteId,
        after: { role: "sales_agent", email: "ne•••@sabarmati.example.com" },
      },
    );
  });

  console.log(
    "Seeded Sabarmati Realty (Ahmedabad): 8 users, 2 teams, 3 developers, 6 projects in Motera, Koteshwar and Chandkheda.",
  );
  console.log(
    `Sign in with any *@sabarmati.example.com user from scripts/seed-data.ts and ${process.env.SEED_PASSWORD ? "SEED_PASSWORD" : `the password "${SEED_DEV_PASSWORD}"`}.`,
  );
  console.log(
    "Owner and Admin use the local seed TOTP secret from scripts/seed-data.ts in an authenticator app.",
  );
}

try {
  await main();
} finally {
  await stopJobs();
  await closePools();
}
