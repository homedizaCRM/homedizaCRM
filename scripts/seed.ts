/**
 * Seeds the fictional "Sabarmati Realty" broker firm in Ahmedabad.
 * Runs entirely through the app and auth roles (RLS applies), like the app itself.
 *   pnpm db:seed
 */
import { createHash, randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { record, type AuditActor } from "@/server/audit";
import { auth } from "@/server/auth";
import { emailHash, encryptField, encryptPlatform } from "@/server/crypto";
import { authDb, closePools, withTenant } from "@/server/db/client";
import {
  inboundSources,
  routingRules,
  activities,
  developers,
  invites,
  leadProjects,
  leads,
  notes,
  memberships,
  projects,
  teamMembers,
  teams,
  tenantSettings,
  tenants,
  userMfa,
} from "@/server/db/schema";
import {
  addActivity,
  ensureDefaultPipeline,
  insertContact,
  recordConsents,
} from "@/server/domain/leads";
import { createTenantWithOwner, encryptMemberEmail } from "@/server/domain/tenancy";
import {
  newSourceToken,
  processInbound,
  receiveInbound,
  SOURCE_TOKEN,
  tokenHash,
  type ResolvedSource,
} from "@/server/domain/inbound";
import type { InboundChannel, LeadSource } from "@/lib/lead-options";
import { normalizePhone, maskPhone } from "@/lib/phone";
import type { Role } from "@/server/policy/permissions";
import { stopJobs } from "@/server/jobs/boss";
import { uuidv7 } from "@/lib/uuid";
import {
  SEED_DEVELOPERS,
  SEED_LEADS,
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

/** Sample leads (M2). Idempotent: skipped when the firm already has leads. */
async function seedLeads() {
  const ids = {} as Record<SeedUserKey, string>;
  for (const u of SEED_USERS) ids[u.key] = await ensureUser(u.email, u.name);
  const created = await withTenant({ tenantId: SEED_TENANT_ID, userId: ids.owner }, async (tx) => {
    const tenantId = SEED_TENANT_ID;
    const [{ n }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(leads)) as [
      { n: number },
    ];
    if (n > 0) return 0;
    const pipeline = await ensureDefaultPipeline(tx, tenantId);
    const stageId = (name: string) => pipeline.stages.find((s) => s.name === name)!;
    const projectRows = await tx.select({ id: projects.id, name: projects.name }).from(projects);
    const contactByPhone = new Map<string, string>();
    for (const l of SEED_LEADS) {
      const by = l.owner ? ids[l.owner] : ids.partner;
      const actor: AuditActor = { tenantId, userId: by, kind: "user", requestId: "seed" };
      const phone = normalizePhone(l.phone)!;
      const email = "email" in l ? l.email : null;
      const at = new Date(Date.now() - l.days * 86_400_000 - 3_600_000);
      const isRepeat = contactByPhone.has(phone);
      // The repeat enquiry is a separate contact on purpose: it shows up as a duplicate to merge.
      const contactId = await insertContact(tx, tenantId, by, {
        name: l.name,
        phone,
        altPhone: null,
        email,
        pan: null,
        aadhaarLast4: null,
        language: null,
        city: "Ahmedabad",
      });
      if (!isRepeat) contactByPhone.set(phone, contactId);
      await recordConsents(
        tx,
        tenantId,
        contactId,
        by,
        {
          source: "partner" in l ? "channel_partner" : l.source === "walk_in" ? "walk_in" : "form",
          purposes: ["servicing"],
        },
        { via: "seed" },
      );
      await record(tx, actor, {
        action: "contact.create",
        entityType: "contact",
        entityId: contactId,
        after: { name: l.name, phone: maskPhone(phone) },
      });
      const stage = stageId(l.stage);
      const leadId = uuidv7();
      await tx.insert(leads).values({
        id: leadId,
        tenantId,
        contactId,
        pipelineId: pipeline.id,
        stageId: stage.id,
        ownerId: l.owner ? ids[l.owner] : null,
        createdBy: by,
        source: l.source,
        subSource: l.sub,
        budgetMinPaise: l.min,
        budgetMaxPaise: l.max,
        bhk: [...l.bhk],
        propertyTypes: ["apartment"],
        localities: [...l.loc],
        tags: [...l.tags],
        closedAt: stage.category === "open" ? null : at,
        lostReason: stage.category === "lost" ? "Bought elsewhere" : null,
        createdAt: at,
        lastActivityAt: at,
        stageChangedAt: at,
      });
      const project = l.project ? projectRows.find((p) => p.name === l.project) : undefined;
      if (project)
        await tx.insert(leadProjects).values({ tenantId, leadId, projectId: project.id });
      await tx.insert(activities).values({
        id: uuidv7(),
        tenantId,
        leadId,
        actorUserId: by,
        kind: "created",
        data: { stage: stage.name, source: l.source },
        createdAt: at,
      });
      if (l.stage !== "New") {
        const noteId = uuidv7();
        await tx.insert(notes).values({
          id: noteId,
          tenantId,
          leadId,
          authorId: by,
          body: "Spoke on the phone. Wants a corner unit with good ventilation; visiting this weekend.",
        });
        await addActivity(tx, tenantId, leadId, by, "note_added", { noteId });
      }
      await record(tx, actor, {
        action: "lead.create",
        entityType: "lead",
        entityId: leadId,
        after: { contactId, source: l.source, stageId: stage.id },
      });
    }
    return SEED_LEADS.length;
  });
  if (created)
    console.log(`Seeded ${created} sample leads (two share a phone number, to show merge).`);
}

/** Sample lead sources, routing rules and a few inbound leads (M3). Idempotent. */
async function seedInbound() {
  const ids = {} as Record<SeedUserKey, string>;
  for (const u of SEED_USERS) ids[u.key] = await ensureUser(u.email, u.name);
  const tenantId = SEED_TENANT_ID;
  const made = await withTenant({ tenantId, userId: ids.owner }, async (tx) => {
    const [{ n }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(inboundSources)) as [
      { n: number },
    ];
    if (n > 0) return null;
    const skyline = (
      await tx
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.name, "Sabarmati Skyline"))
    )[0]?.id;
    const add = async (
      channel: InboundChannel,
      name: string,
      leadSource: LeadSource,
      extra: Partial<typeof inboundSources.$inferInsert> = {},
    ) => {
      const token = newSourceToken(tenantId);
      const id = uuidv7();
      await tx.insert(inboundSources).values({
        id,
        tenantId,
        channel,
        name,
        tokenEnc: await encryptField(tx, tenantId, SOURCE_TOKEN, token),
        tokenHash: tokenHash(tenantId, token),
        leadSource,
        createdBy: ids.owner,
        ...extra,
      });
      return id;
    };
    const website = await add("web_form", "Website enquiry", "website", {
      form: {
        title: "Find your home in Ahmedabad",
        intro: "Tell us what you need and we'll call you within the hour.",
        askEmail: true,
        askBudget: true,
        askMessage: true,
        thanks: null,
      },
    });
    const skylineForm = await add("web_form", "Skyline landing page", "campaign", {
      projectId: skyline ?? null,
      form: {
        title: "Sabarmati Skyline: 3 & 4 BHK in Motera",
        intro: "Get the price sheet and book a site visit.",
        askEmail: false,
        askBudget: false,
        askMessage: true,
        thanks: "Thank you! Our Motera team will call you shortly.",
      },
    });
    const portal = await add("portal_email", "99acres and MagicBricks emails", "portal");
    await add("google_ads", "Google Ads lead form", "campaign");
    const missed = await add("missed_call", "Missed-call number", "missed_call");
    await tx.insert(routingRules).values([
      {
        id: uuidv7(),
        tenantId,
        name: "Portal leads to the call team",
        position: 0,
        match: { channels: ["portal_email", "missed_call"] },
        strategy: "round_robin",
        assigneeIds: [ids.telecaller, ids.agent2],
        createdBy: ids.owner,
      },
      {
        id: uuidv7(),
        tenantId,
        name: "Skyline enquiries to Arjun",
        position: 1,
        match: { projectIds: skyline ? [skyline] : [] },
        strategy: "single",
        assigneeIds: [ids.agent],
        createdBy: ids.owner,
      },
      {
        id: uuidv7(),
        tenantId,
        name: "Website and ads",
        position: 2,
        match: { channels: ["web_form", "google_ads", "meta"] },
        strategy: "round_robin",
        assigneeIds: [ids.agent, ids.agent2],
        createdBy: ids.owner,
      },
    ]);
    await tx
      .update(tenantSettings)
      .set({ routingFallbackOwnerId: ids.manager })
      .where(eq(tenantSettings.tenantId, tenantId));
    const rows = await tx.select().from(inboundSources);
    const byId = new Map(rows.map((r) => [r.id, r]));
    return {
      website: byId.get(website)!,
      skyline: byId.get(skylineForm)!,
      portal: byId.get(portal)!,
      missed: byId.get(missed)!,
    };
  });
  if (!made) return;
  // Fictional enquiries, run through the real pipeline (parse, dedupe, route, SLA, notify).
  const samples: [ResolvedSource, Record<string, unknown>, string | null][] = [
    [
      made.portal,
      {
        from: "responses@99acres.example",
        subject: "New response on Sabarmati Skyline",
        text: "Name : Neha Trivedi\nMobile : 7000000201\nProject : Sabarmati Skyline\nLocality : Motera\nBudget : 1.5 - 2 Cr\nMessage : Looking for a 3 BHK, east facing.",
      },
      "seed-99acres-1",
    ],
    [
      made.website,
      {
        name: "Harsh Vyas",
        phone: "7000000202",
        budget: "75 L",
        message: "2 BHK near Chandkheda metro",
      },
      null,
    ],
    [
      made.skyline,
      { name: "Pooja Iyer", phone: "7000000203", message: "Please send the price sheet." },
      null,
    ],
    [
      made.missed,
      { CallFrom: "07000000204", CallSid: "seed-call-1", CallTo: "07940001234" },
      "seed-call-1",
    ],
    [
      made.website,
      { name: "Rohan B", phone: "7000000101", message: "Still interested, call me." },
      null,
    ],
  ];
  for (const [src, body, ext] of samples) {
    const r = await receiveInbound(src, { body }, ext);
    await processInbound(tenantId, r.id);
  }
  console.log(
    "Seeded 5 lead sources, 3 routing rules and 5 inbound enquiries (one is a repeat buyer).",
  );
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
    await seedLeads();
    await seedInbound();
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
  await seedLeads();
  await seedInbound();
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
