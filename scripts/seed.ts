/**
 * Seeds the fictional "Sabarmati Realty" broker firm in Ahmedabad.
 * Runs entirely through the app and auth roles (RLS applies), like the app itself.
 *   pnpm db:seed
 */
import { createHash, randomBytes } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { record, type AuditActor } from "@/server/audit";
import { auth } from "@/server/auth";
import { blindIndex, emailHash, encryptField, encryptPlatform } from "@/server/crypto";
import { scanDuplicates } from "@/server/domain/duplicates";
import { CALENDAR_TOKEN } from "@/server/domain/calendar";
import { authDb, closePools, withTenant } from "@/server/db/client";
import {
  buyerPortalLinks,
  paymentReminders,
  bookingPayments,
  inboundSources,
  contacts,
  calls,
  tasks,
  towers,
  units,
  priceSheets,
  messageTemplates,
  messages,
  smartLists,
  routingRules,
  activities,
  developers,
  mandates,
  workflowRuns,
  workflows,
  inventoryShares,
  partnerHoldRequests,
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
  bookings,
  constructionStages,
  resaleOffers,
  expenses,
  commissionRules,
  invoices,
  invoiceFollowups,
  salesTargets,
  campaigns,
  loanCases,
  quotes,
  leadScores,
  bookingPapers,
  waThreads,
  portalListings,
  siteVisits,
  dailyDigests,
  calendarFeeds,
  handovers,
  customFieldDefs,
  savedReports,
  dataRequests,
  channelPartnerProfiles,
  unitPriceEvents,
  priceAlerts,
  referralRewards,
  possessions,
  snagItems,
  referrers,
} from "@/server/db/schema";
import {
  addActivity,
  ensureDefaultPipeline,
  insertContact,
  recordConsents,
} from "@/server/domain/leads";
import { createMandate, setMandateUnits } from "@/server/domain/mandates";
import { createWorkflow, setWorkflowEnabled } from "@/server/domain/workflows";
import { addPartnerLink, createInventoryShare } from "@/server/domain/sharing";
import { createBuyerLink } from "@/server/domain/buyer-portal";
import { saveReminderSettings } from "@/server/domain/payment-reminders";
import { addFollowup } from "@/server/domain/collections";
import {
  saveIncentivePlan,
  setTarget,
  thisMonth,
  workOutIncentives,
} from "@/server/domain/targets";
import { registerBuyer } from "@/server/domain/channel-partners";
import { ensureReferrer, payReward, submitReferral } from "@/server/domain/referrals";
import { createTenantWithOwner, encryptMemberEmail } from "@/server/domain/tenancy";
import { saveFieldDef } from "@/server/domain/custom-fields";
import { createDataRequest } from "@/server/domain/data-requests";
import { createShare, matchesForLead } from "@/server/domain/matching";
import {
  addDays,
  createBooking,
  createInvoiceForBooking,
  issueInvoice,
  recordInvoicePayment,
  saveCommissionRule,
  saveInvoiceDraft,
  savePayment,
  setBookingStage,
} from "@/server/domain/bookings";
import {
  addSnag,
  savePossession,
  setChecklistItem,
  setSnagStatus,
} from "@/server/domain/possession";
import { recordEoi, refundEoi } from "@/server/domain/eoi";
import { completeStage, saveStage, saveUpdate } from "@/server/domain/construction";
import {
  advanceDeal,
  makeOffer,
  respondToOffer,
  setPaper,
  startDeal,
} from "@/server/domain/resale";
import { financialYear, istDateKey } from "@/lib/format";
import { parsePercent } from "@/lib/pricing";
import {
  applyPriceSheet,
  refreshProjectSummary,
  savePriceSheet,
  saveUnit,
  unitInput,
} from "@/server/domain/inventory";
import { createOwner } from "@/server/domain/owners";
import { createLease } from "@/server/domain/leases";
import type { Facing } from "@/lib/inventory-options";
import { parseINR } from "@/lib/format";
import { monthStart } from "@/lib/targets";
import { EMPTY_AUDIENCE } from "@/lib/campaigns";
import { LOAN_DOCS } from "@/lib/loans";
import { saveLoan, updateChecklist } from "@/server/domain/loans";
import { createQuote, quoteInput } from "@/server/domain/quotes";
import { scoreSweep } from "@/server/domain/lead-scores";
import { createPaper, sendPaper } from "@/server/domain/booking-papers";
import { receiveInTx, replyInChat } from "@/server/domain/wa-inbox";
import {
  createFeed,
  saveListing,
  setListingStatus,
  uploadListingPhoto,
} from "@/server/domain/portal-listings";
import { storageEnabled } from "@/server/storage";
import { buildingPng } from "./seed-images";
import { runCampaign, saveCampaign, sendCampaign, setSpend } from "@/server/domain/campaigns";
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
import { istDayStart, parseIstLocal, toIstLocal } from "@/lib/ist";
import { resolvePermissions } from "@/server/policy";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import {
  createTask,
  logCallOutcome,
  queueMessage,
  scheduleVisit,
  setVisitStatus,
} from "@/server/domain/followups";
import { checkIn, startVisit } from "@/server/domain/visit-day";
import {
  SEED_DEVELOPERS,
  SEED_LEADS,
  cr,
  lakh,
  SEED_PROJECTS,
  SEED_TENANT_ID,
  PARTNER_OWNER,
  PARTNER_TENANT_ID,
  SEED_TENANT_SLUG,
  SEED_DEV_PASSWORD,
  SEED_TOTP_SECRET,
  SEED_USERS,
  SEED_PLATFORM_USER,
  type SeedUserKey,
} from "./seed-data";
import { setPlatformAdmin } from "./platform-admin";
import { firmSnapshot, issuePaidInvoice } from "@/server/billing";
import { ensureSubscription, listInvoices, updateSubscription } from "@/server/billing/store";
import { addMonth } from "@/lib/billing";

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
        lostReasonCode: stage.category === "lost" ? "bought_elsewhere" : null,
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

/** M4: message templates, tasks, site visits (one with pickup), calls and messages. Fictional, idempotent. */
async function seedFollowups() {
  const ids = {} as Record<SeedUserKey, string>;
  for (const u of SEED_USERS) ids[u.key] = await ensureUser(u.email, u.name);
  const tenantId = SEED_TENANT_ID;
  const done = await withTenant({ tenantId, userId: ids.owner }, async (tx) => {
    const [{ n }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(messageTemplates)) as [
      { n: number },
    ];
    if (n > 0) return false;
    const subject = (userId: string, role: Role) => ({
      userId,
      role,
      teamIds: [] as string[],
      permissions: resolvePermissions(role, [], []),
      tenantId,
    });
    const owner = subject(ids.owner, "owner");
    // Seed writes on behalf of a member without their team scope (teams are not loaded here).
    const as = (userId: string) => ({
      ...subject(userId, "sales_agent"),
      permissions: owner.permissions,
    });
    const actor: AuditActor = { tenantId, userId: ids.owner, kind: "system", requestId: "seed" };
    // A live demo firm may have changed members or leads since the first seed. Rules are checked
    // before anything is written, so a refused sample is skipped instead of failing the run.
    const sample = async (label: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (e) {
        if (!(e instanceof ValidationError || e instanceof NotFoundError)) throw e;
        console.warn(`Skipped sample ${label}: ${e.message}`);
      }
    };
    const leadOf = async (name: string) =>
      (
        await tx
          .select({ id: leads.id, contactId: leads.contactId })
          .from(leads)
          .innerJoin(contacts, eq(contacts.id, leads.contactId))
          .where(eq(contacts.name, name))
          .limit(1)
      )[0];
    const project = async (name: string) =>
      (await tx.select({ id: projects.id }).from(projects).where(eq(projects.name, name)))[0]?.id ??
      null;

    const tpl = async (v: Omit<typeof messageTemplates.$inferInsert, "tenantId" | "id">) => {
      const id = uuidv7();
      await tx.insert(messageTemplates).values({ id, tenantId, createdBy: ids.owner, ...v });
      await record(tx, actor, {
        action: "template.create",
        entityType: "message_template",
        entityId: id,
        after: { name: v.name, label: v.label },
      });
      return id;
    };
    const visitTpl = await tpl({
      name: "visit_confirmation",
      label: "Site visit confirmation",
      category: "utility",
      body: "Hi {{1}}, your visit to {{2}} is confirmed for {{3}} at {{4}}. {{5}} will meet you there. Reply here if anything changes.",
      variables: [
        { field: "lead.first_name", fallback: "there" },
        { field: "project.name", fallback: "the project" },
        { field: "visit.date", fallback: null },
        { field: "visit.time", fallback: null },
        { field: "agent.name", fallback: "Our team" },
      ],
    });
    const firstTpl = await tpl({
      name: "first_contact",
      label: "Thanks for your enquiry",
      category: "utility",
      body: "Hi {{1}}, thanks for your enquiry with {{2}}. I'm {{3}} and I'll help you find the right home. When is a good time to talk?",
      variables: [
        { field: "lead.first_name", fallback: "there" },
        { field: "firm.name", fallback: null },
        { field: "agent.name", fallback: null },
      ],
    });
    await tpl({
      name: "brochure_share",
      label: "Share brochure link",
      category: "marketing",
      body: "Hi {{1}}, here is the brochure you asked for: {{2}}",
      variables: [
        { field: "lead.first_name", fallback: "there" },
        { field: "custom", fallback: null },
      ],
    });

    // WhatsApp consent recorded at the walk-in for two buyers, so the demo can send templates.
    for (const name of ["Rohan Bhatt", "Priya Soni"]) {
      const l = await leadOf(name);
      if (l)
        await recordConsents(
          tx,
          tenantId,
          l.contactId,
          ids.agent,
          { source: "walk_in", purposes: ["whatsapp"] },
          { via: "seed" },
        );
    }

    const now = Date.now();
    const local = (minutes: number) => toIstLocal(new Date(now + minutes * 60_000));
    const tasksToAdd: [string, string, number, "call" | "follow_up" | "documents", SeedUserKey][] =
      [
        ["Rohan Bhatt", "Call back about the 4 BHK price sheet", -90, "call", "agent"],
        ["Manish Agarwal", "Send Skyline floor plans", 120, "documents", "agent"],
        ["Priya Soni", "Check loan pre-approval status", 24 * 60, "follow_up", "agent"],
        ["Aakash Thakkar", "First call: confirm budget", -30, "call", "telecaller"],
        ["Neel Pandya", "Follow up after Koteshwar visit", 3 * 24 * 60, "follow_up", "agent2"],
        ["Manish Agarwal", "Approve the Skyline discount request", 60, "follow_up", "owner"],
      ];
    for (const [name, title, inMin, kind, who] of tasksToAdd) {
      const l = await leadOf(name);
      if (!l) continue;
      await sample(`task "${title}"`, () =>
        createTask(tx, owner, actor, l.id, {
          title,
          kind,
          priority: inMin < 0 ? "high" : "normal",
          dueAt: parseIstLocal(local(inMin))!,
          assigneeId: ids[who],
        }),
      );
    }

    const rohan = await leadOf("Rohan Bhatt");
    const priya = await leadOf("Priya Soni");
    const neel = await leadOf("Neel Pandya");
    const skyline = await project("Sabarmati Skyline");
    const greens = await project("Koteshwar Greens");
    if (rohan)
      await sample("visit for Rohan", () =>
        scheduleVisit(tx, owner, actor, rohan.id, {
          scheduledAt: parseIstLocal(local(180))!,
          durationMinutes: 60,
          projectId: skyline,
          agentId: ids.agent,
          pickup: true,
          pickupAddress: "C-12 Sample Society, Sabarmati, Ahmedabad",
          pickupAt: parseIstLocal(local(140))!,
          pickupNote: "Sedan from the office",
        }),
      );
    if (priya)
      await sample("visit for Priya", async () => {
        const { id } = await scheduleVisit(tx, owner, actor, priya.id, {
          scheduledAt: parseIstLocal(local(26 * 60))!,
          durationMinutes: 45,
          projectId: skyline,
          agentId: ids.agent,
          pickup: false,
          pickupAddress: null,
          pickupAt: null,
          pickupNote: null,
        });
        const m = await queueMessage(tx, owner, actor, {
          leadId: priya.id,
          templateId: visitTpl,
          visitId: id,
          custom: [],
        });
        await tx
          .update(messages)
          .set({
            status: "read",
            providerMessageId: `wamid.SEED${m.id.slice(-12)}`,
            sentAt: new Date(now - 50 * 60_000),
            deliveredAt: new Date(now - 49 * 60_000),
            readAt: new Date(now - 30 * 60_000),
          })
          .where(eq(messages.id, m.id));
      });
    // M14: a WhatsApp message that didn't reach Rohan, so Today shows the failed-message card.
    if (rohan)
      await sample("failed message for Rohan", async () => {
        const m = await queueMessage(tx, owner, actor, {
          leadId: rohan.id,
          templateId: firstTpl,
          visitId: null,
          custom: [],
        });
        await tx
          .update(messages)
          .set({
            status: "failed",
            attempts: 1,
            error: "131026 undeliverable",
            failedAt: new Date(now - 3 * 60 * 60_000),
            sentBy: ids.agent,
          })
          .where(eq(messages.id, m.id));
      });
    if (neel)
      await sample("visit for Neel", async () => {
        const { id } = await scheduleVisit(tx, owner, actor, neel.id, {
          scheduledAt: parseIstLocal(local(-2 * 24 * 60))!,
          durationMinutes: 60,
          projectId: greens,
          agentId: ids.agent2,
          pickup: false,
          pickupAddress: null,
          pickupAt: null,
          pickupNote: null,
        });
        await setVisitStatus(tx, as(ids.agent2), actor, id, {
          status: "done",
          interest: "warm",
          liked: ["location", "amenities"],
          concerns: ["price"],
          nextStep: "family_visit",
          rating: 4,
          feedback: "Liked the garden-facing units; wants to compare with Chandkheda.",
        });
      });
    if (rohan)
      await sample("call for Rohan", () =>
        logCallOutcome(tx, as(ids.agent), actor, {
          callId: null,
          leadId: rohan.id,
          outcome: "visit_planned",
          note: "Wants to see Skyline today with family.",
          durationMinutes: 6,
          followUp: null,
        }),
      );
    await tx.insert(smartLists).values({
      id: uuidv7(),
      tenantId,
      userId: null,
      name: "Hot, no next step",
      filters: { tag: "hot", followup: "none" },
      createdBy: ids.owner,
    });
    return true;
  });
  if (done)
    console.log("Added follow-ups: WhatsApp templates, tasks, site visits, a call and a message.");
}

/** M5 sample inventory: towers, units, price sheets and one resale flat. Fictional; idempotent. */
/** M6: a WhatsApp template with a share link field and one shared link for Rohan. Idempotent. */
async function seedMatching() {
  const ids = {} as Record<SeedUserKey, string>;
  for (const u of SEED_USERS) ids[u.key] = await ensureUser(u.email, u.name);
  const tenantId = SEED_TENANT_ID;
  await withTenant({ tenantId, userId: ids.agent }, async (tx) => {
    const [has] = await tx
      .select({ id: messageTemplates.id })
      .from(messageTemplates)
      .where(eq(messageTemplates.name, "homes_for_you"))
      .limit(1);
    if (has) return;
    const actor: AuditActor = { tenantId, userId: ids.agent, kind: "system", requestId: "seed" };
    const tplId = uuidv7();
    await tx.insert(messageTemplates).values({
      id: tplId,
      tenantId,
      createdBy: ids.owner,
      name: "homes_for_you",
      label: "Homes picked for you",
      category: "marketing",
      body: "Hi {{1}}, {{2}} here. I picked a few homes that fit what you're looking for: {{3}}",
      variables: [
        { field: "lead.first_name", fallback: "there" },
        { field: "agent.name", fallback: "Your agent" },
        { field: "share.link", fallback: null },
      ],
    });
    await record(tx, actor, {
      action: "template.create",
      entityType: "message_template",
      entityId: tplId,
      after: { name: "homes_for_you", label: "Homes picked for you" },
    });
    const owner = resolvePermissions("owner", [], []);
    const agent = {
      userId: ids.agent,
      role: "sales_agent" as Role,
      teamIds: [],
      permissions: owner,
      tenantId,
    };
    const [rohan] = await tx
      .select({ id: leads.id })
      .from(leads)
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(eq(contacts.name, "Rohan Bhatt"))
      .limit(1);
    if (!rohan) return;
    try {
      const m = await matchesForLead(tx, agent, rohan.id);
      const pick = m.units.slice(0, 3).map((u) => u.id);
      if (pick.length)
        await createShare(
          tx,
          agent,
          actor,
          {
            leadId: rohan.id,
            unitIds: pick,
            days: 14,
            note: "Three options near the stadium. Free for a visit on Sunday?",
            templateId: null,
          },
          process.env.APP_URL ?? "http://localhost:3000",
        );
    } catch (e) {
      if (!(e instanceof ValidationError || e instanceof NotFoundError)) throw e;
      console.warn(`Skipped sample share link: ${e.message}`);
    }
  });
  console.log("Added matching: a share-link WhatsApp template and a shared link for Rohan Bhatt.");
}

async function seedBookings() {
  const ids = {} as Record<SeedUserKey, string>;
  for (const u of SEED_USERS) ids[u.key] = await ensureUser(u.email, u.name);
  const tenantId = SEED_TENANT_ID;
  const made = await withTenant({ tenantId, userId: ids.owner }, async (tx) => {
    const [has] = await tx.select({ id: commissionRules.id }).from(commissionRules).limit(1);
    if (has) return false;
    const owner = {
      userId: ids.owner,
      role: "owner" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("owner", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId: ids.owner, kind: "system", requestId: "seed" };
    await tx
      .update(tenantSettings)
      .set({ invoicePrefix: "SR" })
      .where(eq(tenantSettings.tenantId, tenantId));
    const dev = async (name: string) =>
      (await tx.select({ id: developers.id }).from(developers).where(eq(developers.name, name)))[0]
        ?.id;
    const proj = async (name: string) =>
      (await tx.select({ id: projects.id }).from(projects).where(eq(projects.name, name)))[0]?.id;
    const fyStart = `${financialYear(new Date()).slice(0, 4)}-04-01`;
    for (const [name, percent] of [
      ["Riverfront Developers", "2"],
      ["Sanskar Infra", "1.75"],
      ["Navkar Buildcon", "2"],
    ] as const) {
      const developerId = await dev(name);
      if (developerId)
        await saveCommissionRule(tx, owner, actor, {
          developerId,
          percent: parsePercent(percent)!,
          effectiveFrom: fyStart,
          note: "Channel partner agreement",
        });
    }
    const skyline = await proj("Sabarmati Skyline");
    if (skyline)
      await saveCommissionRule(tx, owner, actor, {
        projectId: skyline,
        percent: 250,
        effectiveFrom: fyStart,
        note: "Launch-phase rate",
      });

    // One sale: Kiran Chauhan (a won lead) booked a 3 BHK in Sabarmati Skyline.
    const [kiran] = await tx
      .select({ id: leads.id })
      .from(leads)
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(eq(contacts.name, "Kiran Chauhan"))
      .limit(1);
    const [unit] = skyline
      ? await tx
          .select({ id: units.id, pricePaise: units.pricePaise })
          .from(units)
          .where(and(eq(units.projectId, skyline), eq(units.status, "available"), eq(units.bhk, 3)))
          .orderBy(units.unitNumber)
          .limit(1)
      : [];
    if (!kiran || !unit) return true;
    const today = istDateKey(new Date());
    const value = unit.pricePaise ?? 1_92_00_000_00n;
    // A demo firm may have changed its members since it was seeded: only name active ones.
    const [managerActive] = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.userId, ids.manager), eq(memberships.status, "active")))
      .limit(1);
    const { id: bookingId } = await createBooking(tx, owner, actor, {
      leadId: kiran.id,
      unitId: unit.id,
      bookedOn: addDays(today, -18),
      agreementValue: value,
      ownerId: managerActive ? ids.manager : ids.owner,
      notes: "Home loan from a nationalised bank, sanction expected this month.",
      tokenAmount: 2_00_000_00n,
      tokenMode: "neft",
      tokenReference: "UTR …4821",
    });
    const tenth = value / 10n;
    for (const [label, dueOn, amount] of [
      ["On agreement (10%)", addDays(today, 1), tenth - 2_00_000_00n],
      ["Within 45 days (20%)", addDays(today, 30), tenth * 2n],
      ["On slab completion (20%)", addDays(today, 120), tenth * 2n],
      ["On possession (50%)", addDays(today, 540), value - tenth * 5n],
    ] as const)
      await savePayment(tx, owner, actor, { bookingId, label, dueOn, amount });
    await setBookingStage(tx, owner, actor, { bookingId, stage: "agreement" });

    // Bill half the brokerage now; the rest is left to raise from the screen.
    const { id: invoiceId } = await createInvoiceForBooking(tx, owner, actor, bookingId);
    const [b] = await tx
      .select({ commissionPaise: bookings.commissionPaise })
      .from(bookings)
      .where(eq(bookings.id, bookingId));
    const [draft] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId));
    if (b && draft) {
      await saveInvoiceDraft(tx, owner, actor, {
        invoiceId,
        billedName: draft.billedName,
        billedGstin: draft.billedGstin,
        billedStateCode: draft.billedStateCode,
        billedAddress: draft.billedAddress,
        placeOfSupply: draft.placeOfSupply,
        gstBps: 1800,
        sac: "997222",
        dueDate: null,
        notes: "First instalment of brokerage (50%), on agreement.",
        lines: [
          {
            description: "Brokerage, first instalment (50%) on agreement",
            amount: (b.commissionPaise / 200n) * 100n,
          },
        ],
      });
      const [firm] = await tx.select({ gstin: tenantSettings.gstin }).from(tenantSettings).limit(1);
      if (firm?.gstin)
        await issueInvoice(tx, owner, actor, { invoiceId, invoiceDate: addDays(today, -40) });
    }
    return true;
  });
  if (made)
    console.log(
      "Added bookings: commission rules, a Sabarmati Skyline booking for Kiran Chauhan with a payment schedule, and an issued GST invoice.",
    );
}

/**
 * M16 workflows: "Call new leads fast" (on) with a finished and a waiting run so the history shows,
 * and "After a site visit" (off) to switch on. Added once.
 */
async function seedWorkflows() {
  const ids = {} as Record<SeedUserKey, string>;
  for (const u of SEED_USERS) ids[u.key] = await ensureUser(u.email, u.name);
  const tenantId = SEED_TENANT_ID;
  const added = await withTenant({ tenantId, userId: ids.owner }, async (tx) => {
    const [has] = await tx.select({ id: workflows.id }).from(workflows).limit(1);
    if (has) return false;
    const ctx = {
      userId: ids.owner,
      role: "owner" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("owner", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId: ids.owner, kind: "system", requestId: "seed" };
    const { id: fast } = await createWorkflow(tx, ctx, actor, {
      name: "Call new leads fast",
      trigger: "lead_created",
      sources: [],
      stopWhenClosed: true,
      steps: [
        {
          kind: "task",
          delayMinutes: 0,
          title: "Call the new lead",
          taskKind: "call",
          priority: "high",
          dueInHours: 1,
        },
        {
          kind: "notify",
          delayMinutes: 1440,
          to: "lead_owner",
          text: "Has the new lead been called and qualified?",
        },
      ],
    });
    await setWorkflowEnabled(tx, actor, { id: fast, enabled: true });
    const [tpl] = await tx
      .select({ id: messageTemplates.id })
      .from(messageTemplates)
      .where(eq(messageTemplates.active, true))
      .orderBy(messageTemplates.label)
      .limit(1);
    await createWorkflow(tx, ctx, actor, {
      name: "After a site visit",
      trigger: "visit_done",
      sources: [],
      stopWhenClosed: true,
      steps: [
        ...(tpl ? [{ kind: "whatsapp" as const, delayMinutes: 60, templateId: tpl.id }] : []),
        {
          kind: "task" as const,
          delayMinutes: 1440,
          title: "Ask how the visit went and share prices",
          taskKind: "follow_up" as const,
          priority: "normal" as const,
          dueInHours: 4,
        },
      ],
    });
    // M17: a sweep rule, left off so the sample firm gets no surprise tasks.
    await createWorkflow(tx, ctx, actor, {
      name: "Lead gone quiet",
      trigger: "lead_idle",
      idleDays: 7,
      sources: [],
      stopWhenClosed: true,
      steps: [
        {
          kind: "task",
          delayMinutes: 0,
          title: "Call the lead: no news for a week",
          taskKind: "call",
          priority: "normal",
          dueInHours: 24,
        },
      ],
    });
    // History: one lead went through both steps, another is waiting for the reminder.
    const recent = await tx
      .select({ id: leads.id })
      .from(leads)
      .where(isNull(leads.closedAt))
      .orderBy(sql`${leads.createdAt} desc`)
      .limit(2);
    const now = Date.now();
    const at = (h: number) => new Date(now - h * 3_600_000);
    if (recent[0])
      await tx.insert(workflowRuns).values({
        id: uuidv7(),
        tenantId,
        workflowId: fast,
        leadId: recent[0].id,
        status: "done",
        stepIndex: 2,
        log: [
          { step: 0, at: at(30).toISOString(), outcome: "done" },
          { step: 1, at: at(6).toISOString(), outcome: "done" },
        ],
        createdAt: at(30),
        finishedAt: at(6),
      });
    if (recent[1])
      await tx.insert(workflowRuns).values({
        id: uuidv7(),
        tenantId,
        workflowId: fast,
        leadId: recent[1].id,
        stepIndex: 1,
        nextAt: new Date(now + 18 * 3_600_000),
        log: [{ step: 0, at: at(6).toISOString(), outcome: "done" }],
        createdAt: at(6),
      });
    return true;
  });
  if (added)
    console.log(
      'Added workflows: "Call new leads fast" (on, with history) and "After a site visit" (off).',
    );
}

/**
 * M15 developer mandates: an exclusive Sabarmati Skyline mandate from Riverfront Developers that
 * ends within the month (so the reminder and amber chip show), with commission slabs and a block
 * of flats, and a non-exclusive Stadium View mandate starting next month. Added once.
 */
/**
 * M18: Shreeji Developers (a second fictional firm, owner owner@shreeji.example.com) shares Shreeji
 * Skyview live with Sabarmati Realty, whose Partner inventory has the link; Sabarmati shares
 * Sabarmati Skyline with Navrangpura Homes, who has asked to hold a flat.
 */
/**
 * M19 channel partners: Vikram Brokers (the sample partner) with a profile and three registered
 * buyers: one protected, one who booked (a payout is due) and one whose protection ended.
 */
/** M20: a buyer page link on Kiran Chauhan's booking, so staff can open and copy it. */
/**
 * M23: this month's targets for the sales team, a 10 % incentive plan with a ₹25,000 target bonus,
 * and the month worked out (waiting for approval), so the Team page and Today card have numbers.
 */
async function seedTargets() {
  const accounts = SEED_USERS.find((u) => u.key === "accounts")!;
  const manager = SEED_USERS.find((u) => u.key === "manager")!;
  const accountsId = await ensureUser(accounts.email, accounts.name);
  const managerId = await ensureUser(manager.email, manager.name);
  const tenantId = SEED_TENANT_ID;
  const ids: Record<string, string> = {};
  for (const key of ["manager", "agent", "agent2"] as const) {
    const u = SEED_USERS.find((x) => x.key === key)!;
    ids[key] = await ensureUser(u.email, u.name);
  }
  const made = await withTenant({ tenantId, userId: accountsId }, async (tx) => {
    const [has] = await tx.select({ id: salesTargets.id }).from(salesTargets).limit(1);
    if (has) return false;
    const ctxFor = (userId: string, role: Role) => ({
      userId,
      role,
      teamIds: [] as string[],
      permissions: resolvePermissions(role, [], []),
      tenantId,
    });
    const actorFor = (userId: string): AuditActor => ({
      tenantId,
      userId,
      kind: "system",
      requestId: "seed",
    });
    const month = monthStart(thisMonth())!;
    const mgr = ctxFor(managerId, "owner");
    for (const [key, visits, bookingsN, value] of [
      ["manager", 6, 1, "1.5 Cr"],
      ["agent", 12, 2, "3 Cr"],
      ["agent2", 10, 1, "1.5 Cr"],
    ] as const) {
      // On a demo someone may have changed a sample person's role; skip whoever can't have targets.
      try {
        await setTarget(tx, mgr, actorFor(managerId), {
          userId: ids[key]!,
          month,
          visits,
          bookings: bookingsN,
          value: parseINR(value)!,
        });
      } catch (e) {
        if (!(e instanceof NotFoundError)) throw e;
        console.log(`Skipped a sample target: ${key} can't have targets in this firm now.`);
      }
    }
    await saveIncentivePlan(tx, actorFor(accountsId), {
      enabled: true,
      share: 1000,
      bonus: 25_000_00n,
    });
    await workOutIncentives(tx, ctxFor(accountsId, "accounts"), actorFor(accountsId), { month });
    return true;
  });
  if (made)
    console.log(
      "Added this month's sales targets, a 10% incentive plan and this month's incentives to approve.",
    );
}

/**
 * M25: Kiran's SBI loan is sanctioned and part paid out, with a follow-up due today; Rohan is
 * still handing in documents. Bookings → Loans has something to show.
 */
async function seedLoans() {
  const owner = SEED_USERS.find((u) => u.key === "owner")!;
  const ownerId = await ensureUser(owner.email, owner.name);
  const tenantId = SEED_TENANT_ID;
  const made = await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [has] = await tx.select({ id: loanCases.id }).from(loanCases).limit(1);
    if (has) return false;
    const ctx = {
      userId: ownerId,
      role: "owner" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("owner", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId: ownerId, kind: "system", requestId: "seed" };
    const bookingOf = async (name: string) =>
      (
        await tx
          .select({ id: bookings.id })
          .from(bookings)
          .innerJoin(leads, eq(leads.id, bookings.leadId))
          .innerJoin(contacts, eq(contacts.id, leads.contactId))
          .where(eq(contacts.name, name))
          .limit(1)
      )[0]?.id;
    const today = istDateKey(new Date());
    const shift = (days: number) => istDateKey(new Date(Date.now() + days * 86_400_000));
    const kiran = await bookingOf("Kiran Chauhan");
    if (kiran) {
      await saveLoan(tx, ctx, actor, {
        bookingId: kiran,
        status: "disbursing",
        bank: "State Bank of India",
        branch: "Gota",
        bankerName: "Mr. Parikh",
        applied: parseINR("55 L")!,
        sanctioned: parseINR("52 L")!,
        disbursed: parseINR("15 L")!,
        ratePercent: 840,
        tenureYears: 20,
        appliedOn: shift(-30),
        sanctionedOn: shift(-12),
        sanctionValidTill: shift(160),
        nextOn: today,
        nextNote: "Send the second demand letter from the developer",
        feePercent: 30,
      });
      for (const key of LOAN_DOCS)
        if (key !== "developer_noc")
          await updateChecklist(tx, ctx, actor, { op: "tick", bookingId: kiran, key, done: true });
    }
    const rohan = await bookingOf("Rohan Kapoor");
    if (rohan) {
      await saveLoan(tx, ctx, actor, {
        bookingId: rohan,
        status: "docs_pending",
        bank: "HDFC Bank",
        applied: parseINR("40 L")!,
        ratePercent: 850,
        tenureYears: 25,
        nextOn: shift(2),
        nextNote: "Collect salary slips and ITR",
        feePercent: 35,
      });
      for (const key of ["pan", "aadhaar", "photos", "allotment_letter"])
        await updateChecklist(tx, ctx, actor, { op: "tick", bookingId: rohan, key, done: true });
    }
    return true;
  });
  if (made)
    console.log(
      "Added home loan files: Kiran's SBI loan part paid out, Rohan collecting documents.",
    );
}

/**
 * M26: two buyers have cost sheets. Manish's 3 BHK quote was sent and opened twice; Rohan has a 4 BHK
 * quote with a discount, waiting to be sent.
 */
async function seedQuotes() {
  const owner = SEED_USERS.find((u) => u.key === "owner")!;
  const ownerId = await ensureUser(owner.email, owner.name);
  const tenantId = SEED_TENANT_ID;
  const made = await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [tpl] = await tx
      .select({ id: messageTemplates.id })
      .from(messageTemplates)
      .where(eq(messageTemplates.name, "your_cost_sheet"))
      .limit(1);
    if (!tpl) {
      const tplId = uuidv7();
      await tx.insert(messageTemplates).values({
        id: tplId,
        tenantId,
        createdBy: ownerId,
        name: "your_cost_sheet",
        label: "Your cost sheet",
        category: "utility",
        body: "Hi {{1}}, here is the cost sheet you asked for, with every charge and the total: {{2}}. {{3}}",
        variables: [
          { field: "lead.first_name", fallback: "there" },
          { field: "quote.link", fallback: null },
          { field: "agent.name", fallback: "Your agent" },
        ],
      });
      await record(
        tx,
        { tenantId, userId: ownerId, kind: "system", requestId: "seed" },
        {
          action: "template.create",
          entityType: "message_template",
          entityId: tplId,
          after: { name: "your_cost_sheet", label: "Your cost sheet" },
        },
      );
    }
    const [has] = await tx.select({ id: quotes.id }).from(quotes).limit(1);
    if (has) return 0;
    const ctx = {
      userId: ownerId,
      role: "owner" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("owner", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId: ownerId, kind: "system", requestId: "seed" };
    const appUrl = process.env.APP_URL ?? "http://localhost:3000";
    const leadOf = async (name: string) =>
      (
        await tx
          .select({ id: leads.id })
          .from(leads)
          .innerJoin(contacts, eq(contacts.id, leads.contactId))
          .where(and(eq(contacts.name, name), isNull(leads.deletedAt)))
          .orderBy(asc(leads.createdAt))
          .limit(1)
      )[0]?.id;
    // A flat that is free and priced by its project's live price list.
    const flatFor = async (bhk: number) =>
      (
        await tx
          .select({ id: units.id })
          .from(units)
          .innerJoin(
            priceSheets,
            and(eq(priceSheets.projectId, units.projectId), isNotNull(priceSheets.activatedAt)),
          )
          .where(and(eq(units.bhk, bhk), eq(units.status, "available")))
          .orderBy(units.unitNumber)
          .limit(1)
      )[0]?.id;
    let n = 0;
    const manish = await leadOf("Manish Agarwal");
    const three = await flatFor(3);
    if (manish && three) {
      const q = await createQuote(
        tx,
        ctx,
        actor,
        quoteInput.parse({
          leadId: manish,
          unitId: three,
          validDays: 15,
          note: "Price includes one covered parking and club membership.",
        }),
        appUrl,
      );
      await tx
        .update(quotes)
        .set({
          sentAt: new Date(Date.now() - 2 * 86_400_000),
          viewCount: 2,
          lastViewedAt: new Date(Date.now() - 86_400_000),
        })
        .where(eq(quotes.id, q.id));
      n++;
    }
    const rohan = await leadOf("Rohan Bhatt");
    const four = await flatFor(4);
    if (rohan && four) {
      await createQuote(
        tx,
        ctx,
        actor,
        quoteInput.parse({
          leadId: rohan,
          unitId: four,
          discount: "2 L",
          extras: [{ label: "Maintenance deposit (2 years)", amount: "1.2 L" }],
          validDays: 7,
        }),
        appUrl,
      );
      n++;
    }
    return n;
  });
  if (made) console.log(`Added ${made} quotes (cost sheets) for Manish and Rohan.`);
}

/**
 * M27: score every open lead, and let Aakash (in negotiation, quiet for five weeks) drop out of Hot,
 * so Today shows "Call these first" and the managers' "went cold" list. Idempotent.
 */
async function seedScores() {
  const tenantId = SEED_TENANT_ID;
  await scoreSweep(tenantId);
  const cooled = await withTenant({ tenantId }, async (tx) => {
    const [any] = await tx
      .select({ id: leadScores.leadId })
      .from(leadScores)
      .where(isNotNull(leadScores.cooledAt))
      .limit(1);
    if (any) return false;
    const [aakash] = await tx
      .select({ id: leads.id })
      .from(leads)
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(and(eq(contacts.name, "Aakash Thakkar"), isNull(leads.deletedAt)))
      .limit(1);
    if (!aakash) return false;
    const weeksAgo = new Date(Date.now() - 35 * 86_400_000);
    await tx.update(leads).set({ lastActivityAt: weeksAgo }).where(eq(leads.id, aakash.id));
    await tx
      .update(leadScores)
      .set({
        score: 78,
        band: "hot",
        hotAt: new Date(Date.now() - 20 * 86_400_000),
        scoredAt: weeksAgo,
      })
      .where(eq(leadScores.leadId, aakash.id));
    return true;
  });
  if (cooled) {
    await scoreSweep(tenantId);
    console.log("Scored the leads; Aakash Thakkar went cold after five quiet weeks.");
  }
}

/**
 * M24: a few buyers agreed to marketing; one WhatsApp campaign has gone out, an email is in draft,
 * and this month's ad spend is recorded so Campaigns → Ad spend and results has numbers.
 */
async function seedCampaigns() {
  const owner = SEED_USERS.find((u) => u.key === "owner")!;
  const ownerId = await ensureUser(owner.email, owner.name);
  const tenantId = SEED_TENANT_ID;
  const sent = await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [has] = await tx.select({ id: campaigns.id }).from(campaigns).limit(1);
    if (has) return null;
    const ctx = {
      userId: ownerId,
      role: "owner" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("owner", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId: ownerId, kind: "system", requestId: "seed" };
    const byName = async (name: string) =>
      (
        await tx
          .select({ contactId: contacts.id })
          .from(contacts)
          .where(eq(contacts.name, name))
          .limit(1)
      )[0];
    for (const [name, purposes] of [
      ["Rohan Bhatt", ["marketing"]],
      ["Priya Soni", ["marketing"]],
      ["Sneha Kapadia", ["marketing"]],
      ["Meera Iyer", ["marketing"]],
      ["Neel Pandya", ["marketing", "whatsapp"]],
    ] as const) {
      const c = await byName(name);
      if (c)
        await recordConsents(
          tx,
          tenantId,
          c.contactId,
          ownerId,
          { source: "form", purposes },
          { via: "seed" },
        );
    }
    const [tpl] = await tx
      .select({ id: messageTemplates.id })
      .from(messageTemplates)
      .where(eq(messageTemplates.name, "brochure_share"))
      .limit(1);
    const wa = await saveCampaign(tx, ctx, actor, {
      campaignId: null,
      name: "Sabarmati Skyline brochure",
      channel: "whatsapp",
      audience: { ...EMPTY_AUDIENCE, view: "open" },
      templateId: tpl?.id ?? null,
      templateCustom: ["https://homediza.com/skyline-brochure"],
      emailSubject: null,
      emailBody: null,
    });
    await sendCampaign(tx, ctx, actor, { campaignId: wa.id, sendOn: null });
    await saveCampaign(tx, ctx, actor, {
      campaignId: null,
      name: "Weekend site visits, 3 BHK buyers",
      channel: "email",
      audience: { ...EMPTY_AUDIENCE, view: "open", bhk: [3] },
      templateId: null,
      templateCustom: [],
      emailSubject: "{{first_name}}, see Sabarmati Skyline this weekend",
      emailBody:
        "Hello {{first_name}},\n\nShow flats at Sabarmati Skyline are open this Saturday and Sunday, 10 am to 6 pm. Reply to this email or call {{agent_name}} to book a pickup.\n\nTeam {{firm_name}}",
    });
    const month = istDateKey(new Date()).slice(0, 7);
    const [y, m] = month.split("-").map(Number) as [number, number];
    const last = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
    for (const [mo, source, label, amount] of [
      [month, "social", "Facebook", "35000"],
      [month, "social", "Instagram", "20000"],
      [month, "portal", "99acres", "25000"],
      [month, "portal", "MagicBricks", "18000"],
      [month, "campaign", "Diwali offer", "40000"],
      [last, "social", "Facebook", "30000"],
    ] as const)
      await setSpend(tx, ctx, actor, { month: mo, source, label, amount, note: null });
    return wa.id;
  });
  if (!sent) return;
  const { runMessage } = await import("@/server/jobs/messages");
  await runCampaign(tenantId, sent, {
    delivery: {
      whatsapp: async (tid, ids) => {
        for (const id of ids) await runMessage(tid, id);
      },
      email: async () => undefined,
    },
  });
  console.log(
    "Added marketing consent for five buyers, a sent WhatsApp campaign, an email draft and this month's ad spend.",
  );
}

/**
 * M22: Kiran's brokerage invoice is part paid (with TDS, certificate awaited) and overdue, with a
 * follow-up note: the Collections tab has something in every section.
 */
async function seedCollections() {
  const accounts = SEED_USERS.find((u) => u.key === "accounts")!;
  const userId = await ensureUser(accounts.email, accounts.name);
  const tenantId = SEED_TENANT_ID;
  const made = await withTenant({ tenantId, userId }, async (tx) => {
    const [has] = await tx.select({ id: invoiceFollowups.id }).from(invoiceFollowups).limit(1);
    if (has) return false;
    const [inv] = await tx
      .select()
      .from(invoices)
      .where(eq(invoices.status, "issued"))
      .orderBy(asc(invoices.invoiceDate))
      .limit(1);
    if (!inv) return false;
    const ctx = {
      userId,
      role: "accounts" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("accounts", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId, kind: "system", requestId: "seed" };
    const today = istDateKey(new Date());
    // The developer paid half, less 2 % TDS on the brokerage.
    const tds = ((inv.taxablePaise * 2n) / 100n / 100n) * 100n;
    const half = (inv.totalPaise / 2n / 100n) * 100n;
    await recordInvoicePayment(tx, ctx, actor, {
      invoiceId: inv.id,
      receivedOn: addDays(today, -6),
      amount: half - tds,
      tds,
      mode: "neft",
      reference: "UTR …7310",
    });
    await addFollowup(tx, ctx, actor, {
      invoiceId: inv.id,
      note: "Spoke to their accounts team. The balance is with the director for signing.",
      promisedOn: addDays(today, 4),
      nextOn: addDays(today, 2),
    });
    return true;
  });
  if (made)
    console.log("Added a part payment with TDS and a follow-up note on Kiran Chauhan's invoice.");
}

/**
 * M28: Kiran Chauhan's booking form, sent to her buyer page and waiting for her to accept; the
 * allotment letter is a draft. Idempotent.
 */
async function seedPapers() {
  const ownerId = await ensureUser(
    SEED_USERS.find((u) => u.key === "owner")!.email,
    SEED_USERS.find((u) => u.key === "owner")!.name,
  );
  const tenantId = SEED_TENANT_ID;
  const made = await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [has] = await tx.select({ id: bookingPapers.id }).from(bookingPapers).limit(1);
    if (has) return false;
    const [kiran] = await tx
      .select({ id: bookings.id })
      .from(bookings)
      .innerJoin(leads, eq(leads.id, bookings.leadId))
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(and(eq(contacts.name, "Kiran Chauhan"), ne(bookings.stage, "cancelled")))
      .limit(1);
    if (!kiran) return false;
    const ctx = {
      userId: ownerId,
      role: "owner" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("owner", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId: ownerId, kind: "system", requestId: "seed" };
    const form = await createPaper(tx, ctx, actor, { bookingId: kiran.id, kind: "booking_form" });
    await sendPaper(tx, ctx, actor, form.id, process.env.APP_URL ?? "http://localhost:3000");
    await createPaper(tx, ctx, actor, { bookingId: kiran.id, kind: "allotment_letter" });
    return true;
  });
  if (made)
    console.log(
      "Sent Kiran Chauhan's booking form to her buyer page; her allotment letter is a draft.",
    );
}

/** M29: a few WhatsApp chats in the inbox (buyer messages, a reply, a closed window, a new number). */
async function seedInbox() {
  const ownerId = await ensureUser(
    SEED_USERS.find((u) => u.key === "owner")!.email,
    SEED_USERS.find((u) => u.key === "owner")!.name,
  );
  const tenantId = SEED_TENANT_ID;
  const made = await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [has] = await tx.select({ id: waThreads.id }).from(waThreads).limit(1);
    if (has) return false;
    const actor: AuditActor = { tenantId, userId: null, kind: "webhook", requestId: "seed" };
    const ago = (min: number) => new Date(Date.now() - min * 60_000);
    let n = 0;
    const said = (
      phone: string,
      text: string | null,
      at: Date,
      extra: { profileName?: string; mediaType?: "image" } = {},
    ) => ({
      providerMessageId: `wamid.SEED${String(++n).padStart(4, "0")}`,
      from: `91${phone}`,
      at,
      profileName: extra.profileName ?? null,
      kind: extra.mediaType ? ("media" as const) : ("text" as const),
      text,
      mediaType: extra.mediaType ?? null,
    });
    const leadOf = async (name: string) =>
      (
        await tx
          .select({ id: leads.id, ownerId: leads.ownerId })
          .from(leads)
          .innerJoin(contacts, eq(contacts.id, leads.contactId))
          .where(and(eq(contacts.name, name), isNull(leads.deletedAt)))
          .limit(1)
      )[0];
    const sneha = await leadOf("Sneha Kapadia");
    const rohan = await leadOf("Rohan Bhatt");
    if (!sneha?.ownerId || !rohan) return false;
    // Sneha asked, her agent answered, and she wrote again (unread).
    await receiveInTx(tx, tenantId, actor, [
      said("7000000102", "Hi, is the 2 BHK in Koteshwar Greens still available?", ago(180)),
    ]);
    const agentCtx = {
      userId: sneha.ownerId,
      role: "sales_agent" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("sales_agent", [], []),
      tenantId,
    };
    const reply = await replyInChat(
      tx,
      agentCtx,
      { tenantId, userId: sneha.ownerId, kind: "system", requestId: "seed" },
      {
        leadId: sneha.id,
        text: "Yes, two are open on the 6th and 9th floors. Would you like to see them this weekend?",
      },
    );
    await tx
      .update(messages)
      .set({ status: "read", createdAt: ago(170), sentAt: ago(170), readAt: ago(160) })
      .where(eq(messages.id, reply.id));
    await receiveInTx(tx, tenantId, actor, [
      said("7000000102", "Saturday 11 am works. Can you share the location?", ago(20)),
    ]);
    // Rohan sent a photo and a question yesterday; the 24-hour window has closed.
    await receiveInTx(tx, tenantId, actor, [
      said("7000000103", "Is this the view from the 14th floor?", ago(31 * 60), {
        mediaType: "image",
      }),
      said("7000000103", "Please send the 4 BHK floor plan.", ago(30 * 60)),
    ]);
    await tx.update(waThreads).set({ unread: 0 }).where(eq(waThreads.leadId, rohan.id));
    // Priya sent a photo an hour ago.
    await receiveInTx(tx, tenantId, actor, [
      said("7000000104", "Saw this ad. Same price for the corner flat?", ago(60), {
        mediaType: "image",
      }),
    ]);
    // A new number: a new lead, made and routed the way any WhatsApp enquiry would be.
    await receiveInTx(tx, tenantId, actor, [
      said("9898012345", "Hello, do you have 3 BHK flats near SG Highway under 1 Cr?", ago(45), {
        profileName: "Harsh Vyas",
      }),
    ]);
    return true;
  });
  if (made)
    console.log(
      "Added WhatsApp chats: Sneha Kapadia (new message), Rohan Bhatt (window closed), Priya Soni, and a new buyer, Harsh Vyas.",
    );
}

/** M36: three buyers lost a few months ago who are worth another try (fictional). */
/**
 * M37 price news: a price drop on four Sabarmati Skyline homes and two homes just listed there, a
 * small rise at Visat Heights already told to buyers, the "price_update" marketing template, and
 * marketing consent for the buyers who fit, so Inventory → Price news has something to send.
 */
async function seedPriceNews() {
  const tenantId = SEED_TENANT_ID;
  const ownerId = await ensureUser(SEED_USERS[0]!.email, SEED_USERS[0]!.name);
  const done = await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    // Done once: the "price_update" template marks it (other steps can add unit events).
    const [has] = await tx
      .select({ id: messageTemplates.id })
      .from(messageTemplates)
      .where(eq(messageTemplates.name, "price_update"))
      .limit(1);
    if (has) return false;
    const templateId = uuidv7();
    await tx.insert(messageTemplates).values({
      id: templateId,
      tenantId,
      createdBy: ownerId,
      name: "price_update",
      label: "Price update",
      category: "marketing",
      body: "Hi {{1}}, news from {{2}}: {{3}}. Want me to hold a home or share the new price sheet? – {{4}}",
      variables: [
        { field: "lead.first_name", fallback: "there" },
        { field: "project.name", fallback: "our projects" },
        { field: "price.news", fallback: null },
        { field: "agent.name", fallback: "Sabarmati Realty" },
      ],
    });
    const DAY = 86_400_000;
    const projectUnits = async (name: string) => {
      const [p] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.name, name));
      if (!p) return { projectId: null, list: [] };
      const list = await tx
        .select({ id: units.id, price: units.pricePaise, bhk: units.bhk })
        .from(units)
        .where(and(eq(units.projectId, p.id), eq(units.status, "available")))
        .orderBy(asc(units.floor), asc(units.unitNumber));
      // Homes in the middle of the price range, so the project's range and cheapest price stay put.
      const priced = list.filter((u) => u.price !== null);
      const prices = priced.map((u) => u.price!);
      const min = prices.reduce((a, b) => (b < a ? b : a), prices[0] ?? 0n);
      const max = prices.reduce((a, b) => (b > a ? b : a), prices[0] ?? 0n);
      return {
        projectId: p.id,
        list: priced.filter(
          (u) => (u.price! * 955n) / 1000n > min && (u.price! * 1030n) / 1000n < max,
        ),
      };
    };
    // Rounded to the nearest ₹1,000.
    const round = (paise: bigint) => (paise / 100_000n) * 100_000n;
    const skyline = await projectUnits("Sabarmati Skyline");
    if (skyline.projectId) {
      const drop = skyline.list.slice(0, 4);
      for (const u of drop) {
        const to = round((u.price! * 955n) / 1000n);
        await tx.update(units).set({ pricePaise: to }).where(eq(units.id, u.id));
        await tx.insert(unitPriceEvents).values({
          id: uuidv7(),
          tenantId,
          unitId: u.id,
          projectId: skyline.projectId,
          kind: "changed",
          oldPaise: u.price,
          newPaise: to,
          source: "sheet",
          changedBy: ownerId,
          createdAt: new Date(Date.now() - 2 * DAY),
        });
      }
      for (const u of skyline.list.slice(4, 6))
        await tx.insert(unitPriceEvents).values({
          id: uuidv7(),
          tenantId,
          unitId: u.id,
          projectId: skyline.projectId,
          kind: "added",
          newPaise: u.price,
          source: "import",
          changedBy: ownerId,
          createdAt: new Date(Date.now() - 3 * DAY),
        });
    }
    const visat = await projectUnits("Visat Heights");
    if (visat.projectId) {
      for (const u of visat.list.slice(0, 3)) {
        const to = round((u.price! * 1030n) / 1000n);
        await tx.update(units).set({ pricePaise: to }).where(eq(units.id, u.id));
        await tx.insert(unitPriceEvents).values({
          id: uuidv7(),
          tenantId,
          unitId: u.id,
          projectId: visat.projectId,
          kind: "changed",
          oldPaise: u.price,
          newPaise: to,
          source: "sheet",
          changedBy: ownerId,
          createdAt: new Date(Date.now() - 12 * DAY),
        });
      }
      await tx.insert(priceAlerts).values({
        id: uuidv7(),
        tenantId,
        projectId: visat.projectId,
        kind: "price_up",
        headline: "Prices at Visat Heights have been revised. A few homes left at the old rates",
        templateId,
        sentBy: ownerId,
        sentCount: 3,
        skippedCount: 1,
        createdAt: new Date(Date.now() - 11 * DAY),
      });
    }
    // Buyers who said yes to offers at the walk-in (with WhatsApp already recorded).
    for (const name of [
      "Rohan Bhatt",
      "Priya Soni",
      "Harsh Vyas",
      "Pooja Iyer",
      "Manish Agarwal",
    ]) {
      const cs = await tx
        .select({ id: contacts.id })
        .from(contacts)
        .where(and(eq(contacts.name, name), isNull(contacts.anonymizedAt)));
      for (const c of cs)
        await recordConsents(
          tx,
          tenantId,
          c.id,
          ownerId,
          { source: "walk_in", purposes: ["marketing", "whatsapp"] },
          { via: "seed" },
        );
    }
    for (const p of [skyline.projectId, visat.projectId]) if (p) await refreshProjectSummary(tx, p);
    return true;
  });
  if (done) console.log("Added price news: a price drop and new homes at Sabarmati Skyline.");
}

async function seedWinback() {
  const tenantId = SEED_TENANT_ID;
  const people = [
    {
      key: "agent",
      name: "Rekha Iyer",
      phone: "7000000611",
      days: 110,
      reason: "budget",
      note: "Liked Tower B but the price was too much",
      bhk: [3],
      loc: ["Motera"],
      min: lakh(85),
      max: cr(1.1),
    },
    {
      key: "agent2",
      name: "Sanjay Kapoor",
      phone: "7000000612",
      days: 96,
      reason: "not_ready",
      note: "Waiting for his transfer to be confirmed",
      bhk: [2, 3],
      loc: ["Chandkheda"],
      min: lakh(60),
      max: lakh(80),
    },
    {
      key: "agent2",
      name: "Farhan Sheikh",
      phone: "7000000613",
      days: 135,
      reason: "loan",
      note: null,
      bhk: [2],
      loc: ["Sabarmati"],
      min: lakh(55),
      max: lakh(70),
    },
  ] as const;
  const ids: Record<string, string> = {};
  for (const p of people) {
    const u = SEED_USERS.find((x) => x.key === p.key)!;
    ids[p.key] = await ensureUser(u.email, u.name);
  }
  const made = await withTenant({ tenantId, userId: ids.agent }, async (tx) => {
    const [has] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(eq(contacts.name, "Rekha Iyer"))
      .limit(1);
    if (has) return 0;
    const pipeline = await ensureDefaultPipeline(tx, tenantId);
    const lost = pipeline.stages.find((x) => x.category === "lost")!;
    for (const p of people) {
      const by = ids[p.key]!;
      const at = new Date(Date.now() - p.days * 86_400_000);
      const contactId = await insertContact(tx, tenantId, by, {
        name: p.name,
        phone: normalizePhone(p.phone)!,
        altPhone: null,
        email: null,
        pan: null,
        aadhaarLast4: null,
        language: null,
        city: "Ahmedabad",
      });
      await recordConsents(
        tx,
        tenantId,
        contactId,
        by,
        { source: "call", purposes: ["servicing", "whatsapp"] },
        { via: "seed" },
      );
      const leadId = uuidv7();
      await tx.insert(leads).values({
        id: leadId,
        tenantId,
        contactId,
        pipelineId: pipeline.id,
        stageId: lost.id,
        ownerId: by,
        createdBy: by,
        source: "website",
        budgetMinPaise: p.min,
        budgetMaxPaise: p.max,
        bhk: [...p.bhk],
        propertyTypes: ["apartment"],
        localities: [...p.loc],
        closedAt: at,
        lostReason: p.note,
        lostReasonCode: p.reason,
        createdAt: new Date(at.getTime() - 21 * 86_400_000),
        lastActivityAt: at,
        stageChangedAt: at,
        firstRespondedAt: new Date(at.getTime() - 20 * 86_400_000),
      });
      await tx.insert(activities).values({
        id: uuidv7(),
        tenantId,
        leadId,
        actorUserId: by,
        kind: "stage_changed",
        data: { from: "Site visit", to: lost.name, lostReason: p.reason },
        createdAt: at,
      });
    }
    return people.length;
  });
  if (made) console.log(`Added ${made} lost leads worth another try.`);
}

/**
 * M38: Kiran Chauhan (a booked buyer) refers three friends through their link: Meera booked and
 * her reward is waiting for Accounts, Nisha booked and was paid, Kunal is still looking.
 */
async function seedReferrals() {
  const tenantId = SEED_TENANT_ID;
  const ownerId = await ensureUser(SEED_USERS[0]!.email, SEED_USERS[0]!.name);
  const owner = {
    userId: ownerId,
    tenantId,
    role: "owner" as Role,
    teamIds: [] as string[],
    permissions: resolvePermissions("owner", [], []),
  };
  const actor: AuditActor = { tenantId, userId: ownerId, kind: "system", requestId: "seed" };
  const link = await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [kiran] = await tx
      .select({ id: leads.id, contactId: leads.contactId })
      .from(leads)
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(and(eq(contacts.name, "Kiran Chauhan"), isNull(leads.deletedAt)))
      .limit(1);
    if (!kiran) return null;
    const [has] = await tx
      .select({ id: referrers.id })
      .from(referrers)
      .where(eq(referrers.contactId, kiran.contactId))
      .limit(1);
    if (has) return null;
    return ensureReferrer(
      tx,
      owner,
      actor,
      kiran.id,
      process.env.APP_URL ?? "http://localhost:3000",
    );
  });
  if (!link) return;
  const token = link.url.split("/r/")[1]!;
  const meta = { ip: null, userAgent: "seed", requestId: "seed" };
  const friends = [
    { name: "Meera Kapadia", phone: "7000000621", msg: "Looking for a 3 BHK, ready by next year." },
    { name: "Nisha Rao", phone: "7000000622", msg: null },
    { name: "Kunal Mehta", phone: "7000000623", msg: "Kiran said your team was very honest." },
  ];
  for (const f of friends)
    await submitReferral(
      {
        token,
        name: f.name,
        phone: normalizePhone(f.phone)!,
        email: null,
        message: f.msg,
        consentContact: true,
        consentWhatsapp: true,
        consentMarketing: false,
      },
      meta,
    );
  await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [visat] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.name, "Visat Heights"))
      .limit(1);
    if (!visat) return;
    // Mid-priced homes from the top of the list, so price ranges and other samples stay as they are.
    const free = await tx
      .select({ id: units.id, pricePaise: units.pricePaise })
      .from(units)
      .where(and(eq(units.projectId, visat.id), eq(units.status, "available")))
      .orderBy(desc(units.unitNumber))
      .limit(8);
    const prices = free.map((u) => u.pricePaise ?? 0n);
    const mid = free.filter(
      (u) =>
        u.pricePaise !== null &&
        prices.some((p) => p < u.pricePaise!) &&
        prices.some((p) => p > u.pricePaise!),
    );
    const today = istDateKey(new Date());
    const booked: Record<string, string> = {};
    for (const [i, name] of ["Meera Kapadia", "Nisha Rao"].entries()) {
      const unit = mid[i];
      if (!unit) continue;
      const [lead] = await tx
        .select({ id: leads.id })
        .from(leads)
        .innerJoin(contacts, eq(contacts.id, leads.contactId))
        .where(eq(contacts.name, name))
        .limit(1);
      if (!lead) continue;
      const { id } = await createBooking(tx, owner, actor, {
        leadId: lead.id,
        unitId: unit.id,
        bookedOn: addDays(today, i === 0 ? -6 : -40),
        agreementValue: unit.pricePaise!,
      });
      booked[name] = id;
    }
    if (booked["Nisha Rao"]) {
      const [r] = await tx
        .select({ id: referralRewards.id })
        .from(referralRewards)
        .where(eq(referralRewards.bookingId, booked["Nisha Rao"]))
        .limit(1);
      if (r)
        await payReward(tx, actor, {
          rewardId: r.id,
          paidOn: addDays(today, -20),
          reference: "UPI ref 50214",
        });
    }
  });
  console.log("Added referral samples (Kiran Chauhan's code, 3 friends, 2 rewards).");
}

/**
 * M42: Kiran Chauhan's flat is handed over in 25 days: offer letter given, inspection done, three
 * snags (one she reported herself). Meera Kapadia's possession is 75 days away.
 */
async function seedPossession() {
  const tenantId = SEED_TENANT_ID;
  const ownerId = await ensureUser(SEED_USERS[0]!.email, SEED_USERS[0]!.name);
  const owner = {
    userId: ownerId,
    tenantId,
    role: "owner" as Role,
    teamIds: [] as string[],
    permissions: resolvePermissions("owner", [], []),
  };
  const actor: AuditActor = { tenantId, userId: ownerId, kind: "system", requestId: "seed" };
  const made = await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [has] = await tx.select({ id: possessions.id }).from(possessions).limit(1);
    if (has) return false;
    const bookingOf = async (name: string) =>
      (
        await tx
          .select({ id: bookings.id })
          .from(bookings)
          .innerJoin(leads, eq(leads.id, bookings.leadId))
          .innerJoin(contacts, eq(contacts.id, leads.contactId))
          .where(
            and(eq(contacts.name, name), notInArray(bookings.stage, ["cancelled", "tentative"])),
          )
          .limit(1)
      )[0]?.id;
    const today = istDateKey(new Date());
    const kiran = await bookingOf("Kiran Chauhan");
    if (!kiran) return false;
    await savePossession(tx, owner, actor, {
      bookingId: kiran,
      possessionOn: addDays(today, 25),
      offerOn: addDays(today, -10),
      inspectionOn: addDays(today, -3),
      notes: "Developer's handover desk is at the site office, 10 am to 5 pm.",
    });
    for (const [item, d] of [
      ["possession_letter", -10],
      ["occupancy_certificate", -8],
    ] as const)
      await setChecklistItem(tx, owner, actor, {
        bookingId: kiran,
        item,
        doneOn: addDays(today, d),
      });
    const tile = await addSnag(tx, owner, actor, {
      bookingId: kiran,
      room: "kitchen",
      description: "Two wall tiles near the sink are cracked",
    });
    await addSnag(tx, owner, actor, {
      bookingId: kiran,
      room: "doors_windows",
      description: "Balcony sliding door does not lock",
    });
    await setSnagStatus(tx, owner, actor, { snagId: tile.id, status: "fixed" });
    // One she reported from her buyer page.
    await tx.insert(snagItems).values({
      id: uuidv7(),
      tenantId,
      bookingId: kiran,
      room: "bathroom",
      description: "Shower drain is slow",
      source: "buyer",
    });
    const meera = await bookingOf("Meera Kapadia");
    if (meera)
      await savePossession(tx, owner, actor, {
        bookingId: meera,
        possessionOn: addDays(today, 75),
        offerOn: null,
        inspectionOn: null,
        notes: null,
      });
    return true;
  });
  if (made) console.log("Added possession samples (Kiran Chauhan in 25 days, with snags).");
}

/**
 * M45: Visat Heights is being built. Eight stages, five done; Slab 12 was finished three days ago,
 * so the "On slab 12" installments of Meera Kapadia and Nisha Rao are now due (with a demand
 * letter), and "On brickwork" waits. Three site updates, one for staff only.
 */
async function seedConstruction() {
  const tenantId = SEED_TENANT_ID;
  const ownerId = await ensureUser(SEED_USERS[0]!.email, SEED_USERS[0]!.name);
  const owner = {
    userId: ownerId,
    tenantId,
    role: "owner" as Role,
    teamIds: [] as string[],
    permissions: resolvePermissions("owner", [], []),
  };
  const actor: AuditActor = { tenantId, userId: ownerId, kind: "system", requestId: "seed" };
  const made = await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [has] = await tx.select({ id: constructionStages.id }).from(constructionStages).limit(1);
    if (has) return false;
    const [visat] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.name, "Visat Heights"))
      .limit(1);
    if (!visat) return false;
    const today = istDateKey(new Date());
    const now = new Date();
    const plan: [string, number, number | null][] = [
      ["Excavation and foundation", -300, -310],
      ["Plinth", -240, -236],
      ["Slab 4", -170, -165],
      ["Slab 8", -100, -92],
      ["Slab 12", -10, null],
      ["Brickwork", 45, null],
      ["Plaster", 110, null],
      ["Lifts and finishing", 200, null],
    ];
    const ids: Record<string, string> = {};
    for (const [name, planned, done] of plan) {
      const { id } = await saveStage(tx, owner, actor, {
        projectId: visat.id,
        towerId: null,
        name,
        plannedOn: addDays(today, planned),
      });
      ids[name] = id;
      if (done !== null)
        await tx
          .update(constructionStages)
          .set({ completedOn: addDays(today, done) })
          .where(eq(constructionStages.id, id));
    }
    const buyers = await tx
      .select({ id: bookings.id })
      .from(bookings)
      .innerJoin(leads, eq(leads.id, bookings.leadId))
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(
        and(
          inArray(contacts.name, ["Meera Kapadia", "Nisha Rao"]),
          notInArray(bookings.stage, ["cancelled", "tentative"]),
        ),
      );
    for (const b of buyers) {
      await savePayment(tx, owner, actor, {
        bookingId: b.id,
        label: "On slab 12",
        dueOn: null,
        amount: 8_50_000_00n,
        stageId: ids["Slab 12"]!,
      });
      await savePayment(tx, owner, actor, {
        bookingId: b.id,
        label: "On brickwork",
        dueOn: null,
        amount: 6_00_000_00n,
        stageId: ids["Brickwork"]!,
      });
    }
    await completeStage(
      tx,
      owner,
      actor,
      { stageId: ids["Slab 12"]!, completedOn: addDays(today, -3) },
      now,
    );
    const posts: [string, string | null, number, string | null, boolean][] = [
      ["Slab 8 cast", "All columns up to the 8th floor are done.", -92, "Slab 8", true],
      [
        "Slab 12 cast, terrace next",
        "Shuttering comes off this week. Brickwork starts on floors 1–4 after that.",
        -3,
        "Slab 12",
        true,
      ],
      ["Cement delivery delayed by two days", null, -1, null, false],
    ];
    for (const [title, body, d, stage, shared] of posts)
      await saveUpdate(
        tx,
        owner,
        actor,
        {
          projectId: visat.id,
          towerId: null,
          stageId: stage ? ids[stage]! : null,
          title,
          body,
          postedOn: addDays(today, d),
          sharedWithBuyers: shared,
        },
        now,
      );
    return true;
  });
  if (made)
    console.log("Added construction samples (Visat Heights: Slab 12 done, demands raised).");
}

/**
 * M46: offers and a deal on the owners' resale flats. On the first flat two buyers have offered
 * and the owner countered one; on the second an offer was accepted, the token paid five days ago
 * and the agreement signed, with two title papers checked.
 */
/** M47: three months of the firm's own costs (rent, salaries, bills), so Profit has real figures. */
async function seedFinance() {
  const tenantId = SEED_TENANT_ID;
  const ownerId = await ensureUser(SEED_USERS[0]!.email, SEED_USERS[0]!.name);
  await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [has] = await tx.select({ id: expenses.id }).from(expenses).limit(1);
    if (has) return;
    const [proj] = await tx
      .select({ id: projects.id })
      .from(projects)
      .orderBy(asc(projects.createdAt))
      .limit(1);
    const today = istDateKey(new Date());
    const monthBack = (n: number) => {
      const [y, m] = today.split("-").map(Number) as [number, number];
      const d = new Date(Date.UTC(y, m - 1 - n, 1));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    };
    const base = { tenantId, createdBy: ownerId };
    // Regular monthly costs: each month's row is copied from the month before.
    const regular = [
      {
        day: "01",
        category: "salaries" as const,
        amount: 1_20_000_00n,
        gst: 0n,
        paidTo: "Staff salaries (3)",
        mode: "neft" as const,
      },
      {
        day: "05",
        category: "rent" as const,
        amount: 45_000_00n,
        gst: 0n,
        paidTo: "Office rent, Sindhu Bhavan Road",
        mode: "neft" as const,
      },
      {
        day: "07",
        category: "utilities" as const,
        amount: 1_180_00n,
        gst: 180_00n,
        paidTo: "Office internet",
        mode: "upi" as const,
      },
    ];
    let prev = new Map<string, string>();
    for (const back of [3, 2, 1]) {
      const month = monthBack(back);
      const next = new Map<string, string>();
      for (const r of regular) {
        const id = uuidv7();
        await tx.insert(expenses).values({
          ...base,
          id,
          spentOn: `${month}-${r.day}`,
          category: r.category,
          amountPaise: r.amount,
          gstPaise: r.gst,
          paidTo: r.paidTo,
          mode: r.mode,
          recurring: true,
          copiedFromId: prev.get(r.category) ?? null,
        });
        next.set(r.category, id);
      }
      prev = next;
      await tx.insert(expenses).values([
        {
          ...base,
          id: uuidv7(),
          spentOn: `${month}-12`,
          category: "utilities",
          amountPaise: (5_800n + BigInt(back) * 300n) * 100n,
          paidTo: "Office electricity bill",
          mode: "upi",
        },
        {
          ...base,
          id: uuidv7(),
          spentOn: `${month}-18`,
          category: "travel",
          amountPaise: (2_400n + BigInt(back) * 450n) * 100n,
          paidTo: "Fuel for site visits",
          mode: "cash",
        },
      ]);
    }
    await tx.insert(expenses).values([
      {
        ...base,
        id: uuidv7(),
        spentOn: `${monthBack(2)}-25`,
        category: "professional",
        amountPaise: 23_600_00n,
        gstPaise: 3_600_00n,
        paidTo: "Shah & Mehta, Chartered Accountants",
        mode: "neft",
        note: "Quarterly accounts and GST return",
      },
      {
        ...base,
        id: uuidv7(),
        spentOn: `${monthBack(1)}-21`,
        category: "marketing",
        amountPaise: 14_160_00n,
        gstPaise: 2_160_00n,
        paidTo: "Navrang Printers",
        mode: "upi",
        note: "Brochures and standees for the site",
        projectId: proj?.id ?? null,
      },
      {
        ...base,
        id: uuidv7(),
        spentOn: `${monthBack(1)}-28`,
        category: "software",
        amountPaise: 2_360_00n,
        gstPaise: 360_00n,
        paidTo: "Accounting software",
        mode: "upi",
      },
      // This month so far: bills only, so "Add regular costs" is ready to try.
      {
        ...base,
        id: uuidv7(),
        spentOn: `${today.slice(0, 7)}-01`,
        category: "office",
        amountPaise: 1_850_00n,
        paidTo: "Tea and stationery",
        mode: "cash",
      },
    ]);
  });
}

async function seedResale() {
  const tenantId = SEED_TENANT_ID;
  const ownerId = await ensureUser(SEED_USERS[0]!.email, SEED_USERS[0]!.name);
  const owner = {
    userId: ownerId,
    tenantId,
    role: "owner" as Role,
    teamIds: [] as string[],
    permissions: resolvePermissions("owner", [], []),
  };
  const actor: AuditActor = { tenantId, userId: ownerId, kind: "system", requestId: "seed" };
  const made = await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [has] = await tx.select({ id: resaleOffers.id }).from(resaleOffers).limit(1);
    if (has) return false;
    // The early sample resale flat (M5) predates owners: give it one of the sample owners.
    const [seller] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(isNotNull(contacts.ownerSince))
      .orderBy(asc(contacts.createdAt))
      .limit(1);
    if (seller)
      await tx
        .update(units)
        .set({ ownerId: seller.id })
        .where(and(eq(units.listingKind, "resale"), isNull(units.ownerId)));
    // A flat of the same owner with a deal running, so the older sample flats stay on the market.
    const sellerId = seller?.id;
    if (!sellerId) return false;
    const dealFlat = uuidv7();
    await tx.insert(units).values({
      id: dealFlat,
      tenantId,
      listingKind: "resale",
      unitNumber: "D-503",
      society: "Satyam Skyline",
      locality: "Gota",
      city: "Ahmedabad",
      floor: 5,
      bhk: 3,
      propertyType: "apartment",
      carpetSqft: 1280,
      pricePaise: parseINR("92 L"),
      ageYears: 4,
      ownerId: sellerId,
      createdBy: ownerId,
    });
    const [offerFlat] = await tx
      .select({ id: units.id, pricePaise: units.pricePaise })
      .from(units)
      .where(and(eq(units.listingKind, "resale"), eq(units.unitNumber, "B-402")))
      .limit(1);
    if (!offerFlat?.pricePaise) return false;
    // Three buyers of their own, looking to buy a resale flat.
    const pipeline = await ensureDefaultPipeline(tx, tenantId);
    const stage = pipeline.stages.find((x) => x.category === "open")!;
    const buyers: { id: string }[] = [];
    for (const [name, phone] of [
      ["Kunal Trivedi", "9825077101"],
      ["Pooja Raval", "9825077102"],
      ["Harsh Dave", "9825077103"],
    ] as const) {
      const e164 = normalizePhone(phone)!;
      const contactId = await insertContact(tx, tenantId, ownerId, {
        name,
        phone: e164,
        altPhone: null,
        email: null,
        pan: null,
        aadhaarLast4: null,
        language: null,
        city: "Ahmedabad",
      });
      await recordConsents(
        tx,
        tenantId,
        contactId,
        ownerId,
        { source: "walk_in", purposes: ["servicing"] },
        { via: "seed" },
      );
      const leadId = uuidv7();
      await tx.insert(leads).values({
        id: leadId,
        tenantId,
        contactId,
        pipelineId: pipeline.id,
        stageId: stage.id,
        ownerId,
        createdBy: ownerId,
        source: "walk_in",
        purpose: "buy",
        budgetMinPaise: parseINR("65 L"),
        budgetMaxPaise: parseINR("95 L"),
        bhk: [3],
        propertyTypes: ["apartment"],
        localities: ["Chandkheda", "Gota"],
        possessionTimeline: "immediate",
      });
      await record(tx, actor, {
        action: "contact.create",
        entityType: "contact",
        entityId: contactId,
        after: { name, phone: maskPhone(e164) },
      });
      await record(tx, actor, {
        action: "lead.create",
        entityType: "lead",
        entityId: leadId,
        after: { source: "walk_in" },
      });
      buyers.push({ id: leadId });
    }
    const flats = [offerFlat, { id: dealFlat, pricePaise: parseINR("92 L") }];
    const [a, b] = flats as [
      { id: string; pricePaise: bigint },
      { id: string; pricePaise: bigint },
    ];
    const lakh = 100_000_00n;
    const now = new Date();
    const today = istDateKey(now);
    const pct = (p: bigint, n: bigint) => ((p * n) / 100n / lakh) * lakh;
    // Flat 1: two live offers, one countered.
    const o1 = await makeOffer(
      tx,
      owner,
      actor,
      {
        unitId: a.id,
        leadId: buyers[0]!.id,
        amount: pct(a.pricePaise, 92n),
        validTill: addDays(today, 7),
        note: "Home loan pre-approved; can pay 25% within a month.",
      },
      now,
    );
    await respondToOffer(
      tx,
      owner,
      actor,
      { offerId: o1.id, answer: "counter", counter: pct(a.pricePaise, 97n) },
      now,
    );
    await makeOffer(
      tx,
      owner,
      actor,
      { unitId: a.id, leadId: buyers[1]!.id, amount: pct(a.pricePaise, 88n), validTill: null },
      now,
    );
    // Flat 2: accepted, token paid, agreement signed.
    const o3 = await makeOffer(
      tx,
      owner,
      actor,
      { unitId: b.id, leadId: buyers[2]!.id, amount: pct(b.pricePaise, 95n), validTill: null },
      now,
    );
    await respondToOffer(tx, owner, actor, { offerId: o3.id, answer: "accept" }, now);
    const price = pct(b.pricePaise, 95n);
    const deal = await startDeal(
      tx,
      owner,
      actor,
      {
        offerId: o3.id,
        price,
        token: lakh,
        tokenOn: addDays(today, -5),
        agreementOn: null,
        brokerageSeller: price / 100n,
        brokerageBuyer: price / 100n,
        notes: "Seller's HDFC loan to be closed before registration.",
      },
      now,
    );
    for (const paper of ["index_ii", "share_certificate"] as const)
      await setPaper(tx, owner, actor, { dealId: deal.id, paper, doneOn: addDays(today, -3) }, now);
    await advanceDeal(tx, owner, actor, { dealId: deal.id, on: addDays(today, -2) }, now);
    // Back-date the offers so the story reads in order.
    await tx
      .update(resaleOffers)
      .set({ offeredOn: addDays(today, -8), decidedOn: addDays(today, -6) })
      .where(eq(resaleOffers.id, o3.id));
    await tx
      .update(resaleOffers)
      .set({ offeredOn: addDays(today, -3) })
      .where(ne(resaleOffers.id, o3.id));
    return true;
  });
  if (made)
    console.log("Added resale samples (two offers on one flat, a deal at agreement on another).");
}

/**
 * M43: Riverfront Residency is pre-launch and taking EOIs (usual token ₹2 L, launch in 20 days).
 * Four buyers are in the queue; one took the token back.
 */
async function seedEoi() {
  const tenantId = SEED_TENANT_ID;
  const ownerId = await ensureUser(SEED_USERS[0]!.email, SEED_USERS[0]!.name);
  const owner = {
    userId: ownerId,
    tenantId,
    role: "owner" as Role,
    teamIds: [] as string[],
    permissions: resolvePermissions("owner", [], []),
  };
  const actor: AuditActor = { tenantId, userId: ownerId, kind: "system", requestId: "seed" };
  const made = await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [has] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.name, "Riverfront Residency"))
      .limit(1);
    if (has) return false;
    const [dev] = await tx.select({ id: developers.id }).from(developers).limit(1);
    const today = istDateKey(new Date());
    const projectId = uuidv7();
    await tx.insert(projects).values({
      id: projectId,
      tenantId,
      developerId: dev?.id ?? null,
      name: "Riverfront Residency",
      locality: "Ambli",
      city: "Ahmedabad",
      status: "pre_launch",
      propertyType: "apartment",
      bhkOptions: [3, 4],
      minPricePaise: 1_45_00_000_00n,
      maxPricePaise: 2_60_00_000_00n,
      possessionDate: "2030-03-31",
      description: "Two towers of 3 and 4 BHK homes facing the riverfront garden. Launching soon.",
      eoiOpen: true,
      eoiTokenPaise: 2_00_000_00n,
      launchOn: addDays(today, 20),
    });
    const towerIds: Record<string, string> = {};
    for (const [i, name] of ["Tower A", "Tower B"].entries()) {
      const id = uuidv7();
      towerIds[name] = id;
      await tx
        .insert(towers)
        .values({ id, tenantId, projectId, name, totalFloors: 12, position: i });
      for (let floor = 1; floor <= 12; floor++)
        for (const [j, bhk] of [3, 4].entries())
          await tx.insert(units).values({
            id: uuidv7(),
            tenantId,
            projectId,
            towerId: id,
            unitNumber: `R${name.slice(-1)}-${floor}0${j + 1}`,
            floor,
            bhk,
            propertyType: "apartment",
            carpetSqft: bhk === 3 ? 1750 : 2400,
            pricePaise:
              (bhk === 3 ? 1_45_00_000_00n : 2_00_00_000_00n) + BigInt(floor) * 1_00_000_00n,
            status: "available",
            createdBy: ownerId,
          });
    }
    // Four open buyers without a booking, in a fixed order.
    const buyers = await tx
      .select({ id: leads.id })
      .from(leads)
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(
        and(
          isNull(leads.deletedAt),
          sql`not exists (select 1 from bookings b where b.lead_id = ${leads.id})`,
          sql`${contacts.name} not like 'Erased%'`,
        ),
      )
      .orderBy(asc(contacts.name))
      .limit(4);
    const wishes = [
      {
        bhk: [4],
        tower: "Tower A",
        floorBand: "high" as const,
        budget: "2.6 Cr",
        days: -12,
        mode: "cheque" as const,
        ref: "CHQ 448120",
      },
      {
        bhk: [3],
        tower: null,
        floorBand: "mid" as const,
        budget: "1.7 Cr",
        days: -9,
        mode: "neft" as const,
        ref: "UTR 3381902",
      },
      {
        bhk: [3, 4],
        tower: "Tower B",
        floorBand: "any" as const,
        budget: null,
        days: -6,
        mode: "upi" as const,
        ref: null,
      },
      {
        bhk: [3],
        tower: null,
        floorBand: "low" as const,
        budget: "1.6 Cr",
        days: -4,
        mode: "cheque" as const,
        ref: "CHQ 448377",
      },
    ];
    const made: string[] = [];
    for (const [i, b] of buyers.entries()) {
      const w = wishes[i]!;
      const r = await recordEoi(tx, owner, actor, {
        leadId: b.id,
        projectId,
        token: 2_00_000_00n,
        paidOn: addDays(today, w.days),
        mode: w.mode,
        reference: w.ref,
        bhk: w.bhk,
        towerId: w.tower ? towerIds[w.tower]! : null,
        floorBand: w.floorBand,
        budgetMax: w.budget ? parseINR(w.budget) : null,
        notes: null,
      });
      made.push(r.id);
    }
    // The third buyer changed their mind and took the token back.
    if (made[2])
      await refundEoi(tx, owner, actor, {
        eoiId: made[2],
        refundedOn: addDays(today, -2),
        amount: null,
        reference: "NEFT 5520193",
      });
    return true;
  });
  if (made) console.log("Added a pre-launch project, Riverfront Residency, with 4 EOIs.");
}

/**
 * M44: the telecaller's calling queue: two new enquiries, a call-back that is due, an unanswered
 * buyer to try again, and a quiet one; plus two calls already made today for the numbers.
 */
async function seedCallQueue() {
  const tenantId = SEED_TENANT_ID;
  const ownerId = await ensureUser(SEED_USERS[0]!.email, SEED_USERS[0]!.name);
  const tc = SEED_USERS.find((u) => u.key === "telecaller")!;
  const callerId = await ensureUser(tc.email, tc.name);
  const made = await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [has] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(eq(contacts.name, "Vipul Shah"))
      .limit(1);
    if (has) return false;
    const pipeline = await ensureDefaultPipeline(tx, tenantId);
    const stage = (name: string) =>
      (pipeline.stages.find((x) => x.name === name) ?? pipeline.stages[0]!).id;
    const now = Date.now();
    const H = 3_600_000;
    const D = 24 * H;
    const plans = [
      {
        name: "Vipul Shah",
        phone: "+919825061401",
        source: "portal" as const,
        sub: "99acres",
        stage: "New",
        ago: 2 * H,
        bhk: [2],
        min: "70 L",
        max: "90 L",
        loc: ["Thaltej"],
        kind: "new",
      },
      {
        name: "Kinjal Patel",
        phone: "+919825061402",
        source: "website" as const,
        sub: null,
        stage: "New",
        ago: 25 * 60_000,
        bhk: [3],
        min: "1.1 Cr",
        max: "1.4 Cr",
        loc: ["Motera"],
        kind: "new",
      },
      {
        name: "Bhavesh Modi",
        phone: "+919825061403",
        source: "referral" as const,
        sub: null,
        stage: "Contacted",
        ago: 3 * D,
        bhk: [3],
        min: "95 L",
        max: "1.2 Cr",
        loc: ["Motera", "Sabarmati"],
        kind: "callback",
      },
      {
        name: "Nirali Trivedi",
        phone: "+919825061404",
        source: "social" as const,
        sub: "Instagram",
        stage: "New",
        ago: 1 * D,
        bhk: [2, 3],
        min: "80 L",
        max: "1 Cr",
        loc: ["Bopal"],
        kind: "retry",
      },
      {
        name: "Darshan Joshi",
        phone: "+919825061405",
        source: "walk_in" as const,
        sub: null,
        stage: "Contacted",
        ago: 20 * D,
        bhk: [4],
        min: "1.8 Cr",
        max: "2.4 Cr",
        loc: ["Ambli"],
        kind: "quiet",
      },
      {
        name: "Hiral Desai",
        phone: "+919825061406",
        source: "portal" as const,
        sub: "MagicBricks",
        stage: "Contacted",
        ago: 2 * D,
        bhk: [3],
        min: "1 Cr",
        max: "1.3 Cr",
        loc: ["Prahlad Nagar"],
        kind: "today",
      },
    ];
    for (const p of plans) {
      const at = new Date(now - p.ago);
      const contactId = await insertContact(tx, tenantId, callerId, {
        name: p.name,
        phone: p.phone,
        altPhone: null,
        email: null,
        pan: null,
        aadhaarLast4: null,
        language: null,
        city: "Ahmedabad",
      });
      await recordConsents(
        tx,
        tenantId,
        contactId,
        callerId,
        { source: p.source === "walk_in" ? "walk_in" : "form", purposes: ["servicing"] },
        { via: "seed" },
      );
      const leadId = uuidv7();
      const responded = p.kind === "new" ? null : at;
      const lastTouch =
        p.kind === "quiet" ? new Date(now - 12 * D) : p.kind === "new" ? at : new Date(now - 3 * H);
      await tx.insert(leads).values({
        id: leadId,
        tenantId,
        contactId,
        pipelineId: pipeline.id,
        stageId: stage(p.stage),
        ownerId: callerId,
        createdBy: callerId,
        source: p.source,
        subSource: p.sub,
        budgetMinPaise: parseINR(p.min),
        budgetMaxPaise: parseINR(p.max),
        bhk: p.bhk,
        localities: p.loc,
        createdAt: at,
        firstResponseDueAt: new Date(at.getTime() + 15 * 60_000),
        firstRespondedAt: responded,
        lastActivityAt: lastTouch,
      });
      await tx.insert(activities).values({
        id: uuidv7(),
        tenantId,
        leadId,
        actorUserId: callerId,
        kind: "created",
        data: { stage: p.stage },
        createdAt: at,
      });
      const callAt = (
        ago: number,
        outcome: "no_answer" | "interested" | "call_back",
        mins: number,
      ) =>
        tx.insert(calls).values({
          id: uuidv7(),
          tenantId,
          leadId,
          userId: callerId,
          via: "manual",
          status: outcome === "no_answer" ? "no_answer" : "completed",
          outcome,
          durationSeconds: mins * 60,
          startedAt: new Date(now - ago),
          endedAt: new Date(now - ago + mins * 60_000),
        });
      if (p.kind === "callback") {
        await callAt(2 * D, "call_back", 3);
        await tx.insert(tasks).values({
          id: uuidv7(),
          tenantId,
          leadId,
          assigneeId: callerId,
          createdBy: callerId,
          kind: "call",
          title: "Call back",
          dueAt: new Date(now - H),
        });
      }
      if (p.kind === "retry") await callAt(3 * H, "no_answer", 0);
      if (p.kind === "quiet") await callAt(12 * D, "interested", 5);
      if (p.kind === "today") await callAt(40 * 60_000, "interested", 8);
    }
    return true;
  });
  if (made) console.log("Added the telecaller's calling queue (6 buyers).");
}

/** M35: run the duplicate scan so the repeat enquiries show up on Leads → Possible duplicates. */
async function seedDuplicates() {
  const tenantId = SEED_TENANT_ID;
  const r = await withTenant({ tenantId }, (tx) => scanDuplicates(tx, tenantId));
  if (r.added) console.log(`Found ${r.added} possible duplicate lead pairs.`);
}

/** M34: Arjun's week of leave last week was covered by Pooja and Imran. */
async function seedHandover() {
  const userOf = (key: string) =>
    ensureUser(
      SEED_USERS.find((u) => u.key === key)!.email,
      SEED_USERS.find((u) => u.key === key)!.name,
    );
  const tenantId = SEED_TENANT_ID;
  const manager = await userOf("manager");
  const arjun = await userOf("agent");
  const made = await withTenant({ tenantId, userId: manager }, async (tx) => {
    const [has] = await tx.select({ id: handovers.id }).from(handovers).limit(1);
    if (has) return false;
    const back = istDayStart(new Date(), -4);
    await tx.insert(handovers).values({
      id: uuidv7(),
      tenantId,
      fromUserId: arjun,
      kind: "leave",
      split: "even",
      status: "returned",
      returnAt: new Date(back.getTime() + 7 * 3_600_000),
      returnedAt: new Date(back.getTime() + 7 * 3_600_000),
      counts: { leads: 6, tasks: 3, visits: 1, returned: 6 },
      createdBy: manager,
      createdAt: istDayStart(new Date(), -11),
    });
    return true;
  });
  if (made) console.log("Added last week's leave cover for Arjun Desai.");
}

/** M33: the manager has already added their visits to their phone's calendar. */
async function seedCalendar() {
  const manager = SEED_USERS.find((u) => u.key === "manager")!;
  const userId = await ensureUser(manager.email, manager.name);
  const tenantId = SEED_TENANT_ID;
  const made = await withTenant({ tenantId, userId }, async (tx) => {
    const [has] = await tx.select({ id: calendarFeeds.id }).from(calendarFeeds).limit(1);
    if (has) return false;
    const token = `${tenantId}.${randomBytes(24).toString("base64url")}`;
    await tx.insert(calendarFeeds).values({
      id: uuidv7(),
      tenantId,
      userId,
      tokenHash: blindIndex(tenantId, "identifier", `calendar:${token}`),
      tokenEnc: await encryptField(tx, tenantId, CALENDAR_TOKEN, token),
      details: "names",
      fetchCount: 14,
      lastFetchedAt: new Date(Date.now() - 40 * 60_000),
    });
    return true;
  });
  if (made) console.log("Added the sales manager's calendar link.");
}

/** M32: yesterday's morning digest went out to the sales team (so Today shows "Last sent"). */
async function seedDigest() {
  const userOf = (key: string) =>
    ensureUser(
      SEED_USERS.find((u) => u.key === key)!.email,
      SEED_USERS.find((u) => u.key === key)!.name,
    );
  const ownerId = await userOf("owner");
  const tenantId = SEED_TENANT_ID;
  const ids = [ownerId, await userOf("manager"), await userOf("agent"), await userOf("agent2")];
  const made = await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [has] = await tx.select({ id: dailyDigests.id }).from(dailyDigests).limit(1);
    if (has) return false;
    const yesterday = istDayStart(new Date(), -1);
    const sentAt = new Date(yesterday.getTime() + (7 * 60 + 31) * 60_000);
    for (const userId of ids)
      await tx
        .insert(dailyDigests)
        .values({
          id: uuidv7(),
          tenantId,
          userId,
          day: istDateKey(yesterday),
          status: "sent",
          counts: {
            visits: 1,
            pickups: 0,
            tasksToday: 2,
            overdue: 1,
            waiting: 0,
            hotQuiet: 1,
            wentCold: 0,
            paymentsDue: 0,
            paymentsOverdue: 0,
          },
          sentAt,
        })
        .onConflictDoNothing();
    return true;
  });
  if (made) console.log("Added yesterday's morning digest for the sales team.");
}

/** M31: today's visit day: one agent at the site, one on the way, one to start, and a buyer's rating. */
async function seedVisitDay() {
  const userOf = (key: string) =>
    ensureUser(
      SEED_USERS.find((u) => u.key === key)!.email,
      SEED_USERS.find((u) => u.key === key)!.name,
    );
  const ownerId = await userOf("owner");
  const [agent, agent2] = [await userOf("agent"), await userOf("agent2")];
  const tenantId = SEED_TENANT_ID;
  const made = await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [has] = await tx
      .select({ id: siteVisits.id })
      .from(siteVisits)
      .where(or(isNotNull(siteVisits.stage), isNotNull(siteVisits.buyerRating)))
      .limit(1);
    if (has) return false;
    const ctx = {
      userId: ownerId,
      role: "owner" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("owner", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId: ownerId, kind: "system", requestId: "seed" };
    const leadOf = async (name: string) =>
      (
        await tx
          .select({ id: leads.id })
          .from(leads)
          .innerJoin(contacts, eq(contacts.id, leads.contactId))
          .where(eq(contacts.name, name))
          .limit(1)
      )[0]?.id ?? null;
    const projectOf = async (name: string) =>
      (
        await tx
          .select({ id: projects.id, lat: projects.lat, lng: projects.lng })
          .from(projects)
          .where(eq(projects.name, name))
      )[0] ?? null;
    const at = (min: number) => new Date(Date.now() + min * 60_000);
    const visit = async (
      lead: string,
      agentId: string | null,
      project: string,
      min: number,
    ): Promise<{ id: string; pin: { lat: number | null; lng: number | null } } | null> => {
      const leadId = await leadOf(lead);
      const p = await projectOf(project);
      if (!leadId || !agentId || !p) return null;
      const { id } = await scheduleVisit(tx, ctx, actor, leadId, {
        scheduledAt: at(min),
        durationMinutes: 60,
        projectId: p.id,
        agentId,
        pickup: false,
        pickupAddress: null,
        pickupAt: null,
        pickupNote: null,
      });
      await setVisitStatus(tx, ctx, actor, id, { status: "confirmed" });
      return { id, pin: { lat: p.lat, lng: p.lng } };
    };
    // Aakash is at Koteshwar Greens with Pooja right now (checked in about 80 m from the gate).
    const here = await visit("Aakash Thakkar", agent2, "Koteshwar Greens", -20);
    if (here) {
      const pos =
        here.pin.lat != null && here.pin.lng != null
          ? { lat: here.pin.lat + 0.0007, lng: here.pin.lng, accuracy: 20 }
          : null;
      await checkIn(
        tx,
        { ...ctx, userId: agent2 },
        actor,
        { visitId: here.id, position: pos },
        at(-25),
      );
    }
    // Sneha's agent is on the way to Sabarmati Skyline.
    const going = await visit("Sneha Kapadia", agent, "Sabarmati Skyline", 40);
    if (going) await startVisit(tx, { ...ctx, userId: agent }, actor, going.id, at(-5));
    // Priya's visit later today has not started yet (agent2 tries the buttons in the E2E test).
    await visit("Priya Soni", agent2, "Sabarmati Skyline", 90);
    // Neel rated his finished Koteshwar visit from the link.
    const neel = await leadOf("Neel Pandya");
    if (neel) {
      const [done] = await tx
        .select({ id: siteVisits.id })
        .from(siteVisits)
        .where(and(eq(siteVisits.leadId, neel), eq(siteVisits.status, "done")))
        .limit(1);
      if (done)
        await tx
          .update(siteVisits)
          .set({
            buyerRating: 5,
            buyerComment: "Very patient with our questions about the garden units.",
            buyerRatedAt: at(-24 * 60),
          })
          .where(eq(siteVisits.id, done.id));
    }
    return true;
  });
  if (made)
    console.log(
      "Added today's visit day: Aakash at Koteshwar Greens, Sneha's agent on the way, Priya later today, and Neel's 5-star rating.",
    );
}

/** M30: portal listings on owners' homes (with drawn photos where storage is set up) and a feed. */
async function seedPortals() {
  const ownerId = await ensureUser(
    SEED_USERS.find((u) => u.key === "owner")!.email,
    SEED_USERS.find((u) => u.key === "owner")!.name,
  );
  const tenantId = SEED_TENANT_ID;
  const made = await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [has] = await tx.select({ id: portalListings.id }).from(portalListings).limit(1);
    if (has) return null;
    const ctx = {
      userId: ownerId,
      role: "owner" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("owner", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId: ownerId, kind: "system", requestId: "seed" };
    const unitOf = async (society: string, unitNumber: string) =>
      (
        await tx
          .select({ id: units.id })
          .from(units)
          .where(and(eq(units.society, society), eq(units.unitNumber, unitNumber)))
          .limit(1)
      )[0]?.id;
    const plans = [
      {
        society: "Shyam Bungalows",
        unit: "12",
        headline: "4 BHK bungalow for rent in Thaltej",
        description:
          "Independent bungalow with a private garden, modular kitchen and two covered parkings. Close to SG Highway, schools and offices.",
        photos: 3,
        live: true,
      },
      {
        society: "Shilp Residency",
        unit: "C-202",
        headline: "Well-kept 2 BHK resale in Shilp Residency",
        description:
          "Six-year-old society with lift, garden and security. East facing, airy rooms.",
        photos: 2,
        live: true,
      },
      {
        society: "Orchid Heights",
        unit: "A-1102",
        headline: "Fully furnished 2 BHK on the 11th floor, Bodakdev",
        description: "Ready to move in: furniture, AC in both bedrooms and a city view.",
        photos: 0,
        live: false,
      },
    ];
    const withPhotos = storageEnabled();
    let live = 0;
    let n = 0;
    for (const plan of plans) {
      const unitId = await unitOf(plan.society, plan.unit);
      if (!unitId) continue;
      await saveListing(tx, ctx, actor, {
        unitId,
        headline: plan.headline,
        description: plan.description,
        showPrice: true,
      });
      if (!withPhotos) continue;
      for (let i = 0; i < plan.photos; i++)
        await uploadListingPhoto(tx, ctx, actor, {
          unitId,
          file: new File([Buffer.from(buildingPng(n++))], "photo.png", { type: "image/png" }),
        });
      const [u] = await tx.select({ status: units.status }).from(units).where(eq(units.id, unitId));
      if (plan.live && plan.photos && u?.status === "available") {
        await setListingStatus(tx, ctx, actor, { unitId, status: "live" });
        live++;
      }
    }
    await createFeed(
      tx,
      ctx,
      actor,
      {
        portal: "99acres",
        name: "99acres",
        kinds: ["resale", "rental"],
        contactName: "Sabarmati Realty sales desk",
        contactPhone: "+917000000999",
      },
      process.env.APP_URL ?? "http://localhost:3000",
    );
    return live;
  });
  if (made !== null)
    console.log(
      `Added portal listings (${made} published, 1 draft) and a 99acres feed under Inventory → Portals.`,
    );
}

async function seedBuyerPortal() {
  const ownerId = await ensureUser(
    SEED_USERS.find((u) => u.key === "owner")!.email,
    SEED_USERS.find((u) => u.key === "owner")!.name,
  );
  const tenantId = SEED_TENANT_ID;
  await withTenant({ tenantId, userId: ownerId }, async (tx) => {
    const [has] = await tx.select({ id: buyerPortalLinks.id }).from(buyerPortalLinks).limit(1);
    if (has) return;
    const [kiran] = await tx
      .select({ id: bookings.id })
      .from(bookings)
      .innerJoin(leads, eq(leads.id, bookings.leadId))
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(eq(contacts.name, "Kiran Chauhan"))
      .limit(1);
    if (!kiran) return;
    const ctx = {
      userId: ownerId,
      role: "owner" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("owner", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId: ownerId, kind: "system", requestId: "seed" };
    await createBuyerLink(tx, ctx, actor, kiran.id, process.env.APP_URL ?? "http://localhost:3000");
    // M21: payment reminders on, by email and a WhatsApp template with the instalment fields.
    const templateId = uuidv7();
    await tx.insert(messageTemplates).values({
      id: templateId,
      tenantId,
      name: "payment_reminder",
      label: "Payment reminder",
      language: "en",
      category: "utility",
      body: "Hi {{1}}, a reminder from {{2}}: {{3}} of {{4}} is due on {{5}}. See your payments: {{6}}",
      variables: [
        { field: "lead.first_name", fallback: "there" },
        { field: "firm.name", fallback: null },
        { field: "payment.label", fallback: null },
        { field: "payment.amount", fallback: null },
        { field: "payment.due_date", fallback: null },
        { field: "buyer.link", fallback: "" },
      ],
    });
    await saveReminderSettings(tx, tenantId, actor, {
      enabled: true,
      daysBefore: [7, 1],
      overdueEvery: 7,
      overdueMax: 3,
      email: true,
      whatsappTemplateId: templateId,
    });
    const [next] = await tx
      .select({ id: bookingPayments.id, dueOn: bookingPayments.dueOn })
      .from(bookingPayments)
      .where(
        and(
          eq(bookingPayments.bookingId, kiran.id),
          sql`${bookingPayments.receivedPaise} < ${bookingPayments.amountPaise}`,
        ),
      )
      .orderBy(bookingPayments.dueOn)
      .limit(1);
    if (next?.dueOn)
      await tx.insert(paymentReminders).values({
        tenantId,
        bookingId: kiran.id,
        paymentId: next.id,
        kind: "before",
        sentOn: istDateKey(new Date(Date.now() - 6 * 86_400_000)),
        dueOn: next.dueOn,
        emailed: true,
      });
    console.info("Added a buyer page link and payment reminders on Kiran Chauhan's booking.");
  });
}

async function seedChannelPartners() {
  const ids = {} as Record<SeedUserKey, string>;
  for (const u of SEED_USERS) ids[u.key] = await ensureUser(u.email, u.name);
  const tenantId = SEED_TENANT_ID;
  await withTenant({ tenantId, userId: ids.owner }, async (tx) => {
    const [has] = await tx.select().from(channelPartnerProfiles).limit(1);
    if (has) return;
    const [active] = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(
        and(
          eq(memberships.userId, ids.partner),
          eq(memberships.role, "channel_partner"),
          eq(memberships.status, "active"),
        ),
      );
    if (!active) return;
    const actor: AuditActor = { tenantId, userId: ids.owner, kind: "system", requestId: "seed" };
    const partnerActor: AuditActor = { ...actor, userId: ids.partner, kind: "user" };
    await tx.insert(channelPartnerProfiles).values({
      tenantId,
      userId: ids.partner,
      firmName: "Vikram Brokers",
      reraNumber: "AG/GJ/AHMEDABAD/AA01234",
      payoutBps: 100,
      updatedBy: ids.owner,
    });
    const pipeline = await ensureDefaultPipeline(tx, tenantId);
    const stage = (name: string) =>
      pipeline.stages.find((s) => s.name === name) ?? pipeline.stages[0]!;
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
    const [skyline] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.name, "Sabarmati Skyline"));

    // Meera Iyer was registered by the partner in the base seed.
    const [meera] = await tx
      .select({ id: leads.id, contactId: leads.contactId })
      .from(leads)
      .where(and(eq(leads.createdBy, ids.partner), isNull(leads.deletedAt)))
      .limit(1);
    if (meera)
      await registerBuyer(
        tx,
        tenantId,
        partnerActor,
        { leadId: meera.id, contactId: meera.contactId, partnerUserId: ids.partner },
        daysAgo(2),
      );

    const partnerLead = async (name: string, phone: string, at: Date, stageName: string) => {
      const contactId = await insertContact(tx, tenantId, ids.partner, {
        name,
        phone: normalizePhone(phone)!,
        altPhone: null,
        email: null,
        pan: null,
        aadhaarLast4: null,
        language: null,
        city: "Ahmedabad",
      });
      await recordConsents(
        tx,
        tenantId,
        contactId,
        ids.partner,
        { source: "channel_partner", purposes: ["servicing"] },
        { via: "seed" },
      );
      const st = stage(stageName);
      const leadId = uuidv7();
      await tx.insert(leads).values({
        id: leadId,
        tenantId,
        contactId,
        pipelineId: pipeline.id,
        stageId: st.id,
        ownerId: ids.agent,
        createdBy: ids.partner,
        source: "channel_partner",
        subSource: "Vikram Brokers",
        budgetMinPaise: 80_00_000_00n,
        budgetMaxPaise: 1_00_00_000_00n,
        bhk: [3],
        propertyTypes: ["apartment"],
        localities: ["Motera"],
        closedAt: st.category === "open" ? null : at,
        createdAt: at,
        lastActivityAt: at,
        firstRespondedAt: at,
      });
      if (skyline)
        await tx.insert(leadProjects).values({ tenantId, leadId, projectId: skyline.id });
      await addActivity(tx, tenantId, leadId, ids.partner, "created", {
        stage: st.name,
        source: "channel_partner",
      });
      await registerBuyer(
        tx,
        tenantId,
        partnerActor,
        { leadId, contactId, partnerUserId: ids.partner },
        at,
      );
      return leadId;
    };

    // Rohan Kapoor: registered 40 days ago and booked last week, so Vikram's payout is due.
    const rohan = await partnerLead("Rohan Kapoor", "7000000150", daysAgo(40), "Negotiation");
    const [unit] = skyline
      ? await tx
          .select({ id: units.id, pricePaise: units.pricePaise })
          .from(units)
          .where(and(eq(units.projectId, skyline.id), eq(units.status, "available")))
          .orderBy(units.unitNumber)
          .limit(1)
      : [];
    if (unit) {
      const owner = {
        userId: ids.owner,
        role: "owner" as Role,
        teamIds: [] as string[],
        permissions: resolvePermissions("owner", [], []),
        tenantId,
      };
      await createBooking(tx, owner, actor, {
        leadId: rohan,
        unitId: unit.id,
        bookedOn: addDays(istDateKey(new Date()), -6),
        agreementValue: unit.pricePaise ?? 92_00_000_00n,
        ownerId: ids.agent,
      });
    }
    // Sneha Pandya: registered 100 days ago and never booked, so the protection has ended.
    await partnerLead("Sneha Pandya", "7000000151", daysAgo(100), "Contacted");
  });
}

async function seedSharing() {
  const ownerId = await ensureUser(PARTNER_OWNER.email, PARTNER_OWNER.name);
  await maybeSetPassword(ownerId);
  const [firm] = await withTenant({ tenantId: PARTNER_TENANT_ID }, (tx) =>
    tx.select({ id: tenants.id }).from(tenants).limit(1),
  );
  if (!firm)
    await createTenantWithOwner({
      tenantId: PARTNER_TENANT_ID,
      slug: "shreeji-developers",
      name: "Shreeji Developers",
      city: "Ahmedabad",
      owner: { userId: ownerId, email: PARTNER_OWNER.email },
      meta,
    });
  const asOwner = (tenantId: string, userId: string) => ({
    userId,
    role: "owner" as Role,
    teamIds: [] as string[],
    permissions: resolvePermissions("owner", [], []),
    tenantId,
  });
  const seedActor = (tenantId: string): AuditActor => ({
    tenantId,
    userId: null,
    kind: "system",
    requestId: "seed",
    userAgent: "seed",
  });
  const token = await withTenant({ tenantId: PARTNER_TENANT_ID, userId: ownerId }, async (tx) => {
    const tenantId = PARTNER_TENANT_ID;
    const [has] = await tx.select({ id: inventoryShares.id }).from(inventoryShares).limit(1);
    if (has) return null;
    const projectId = uuidv7();
    await tx.insert(projects).values({
      id: projectId,
      tenantId,
      name: "Shreeji Skyview",
      locality: "Gota",
      city: "Ahmedabad",
      reraNumber: "PR/GJ/AHMEDABAD/AUDA/MAA09931/261126",
      status: "under_construction",
      bhkOptions: [2, 3],
      possessionDate: "2028-06-30",
      amenities: ["clubhouse", "gym", "kids_play_area"],
    });
    const towerId = uuidv7();
    await tx
      .insert(towers)
      .values({ id: towerId, tenantId, projectId, name: "Tower A", totalFloors: 8 });
    const hold = new Date(Date.now() + 2 * 86_400_000);
    for (let f = 1; f <= 8; f++)
      for (let n = 1; n <= 4; n++) {
        const big = n > 2;
        await tx.insert(units).values({
          id: uuidv7(),
          tenantId,
          projectId,
          towerId,
          unitNumber: `A-${f}0${n}`,
          floor: f,
          bhk: big ? 3 : 2,
          carpetSqft: big ? 1050 : 720,
          superSqft: big ? 1640 : 1150,
          pricePaise: BigInt((big ? 92_00_000 : 62_00_000) + f * 50_000) * 100n,
          status: f <= 2 ? "booked" : f === 5 && n === 3 ? "hold" : "available",
          holdUntil: f === 5 && n === 3 ? hold : null,
          holdBy: f === 5 && n === 3 ? ownerId : null,
          createdBy: ownerId,
        });
      }
    await refreshProjectSummary(tx, projectId);
    const { url } = await createInventoryShare(
      tx,
      asOwner(tenantId, ownerId),
      seedActor(tenantId),
      { projectId, partnerName: "Sabarmati Realty", days: 365, showPrices: true, allowHolds: true },
      "https://crm.homediza.com",
    );
    return url.split("/live/")[1]!;
  });

  const sabarmatiOwner = await ensureUser(SEED_USERS[0].email, SEED_USERS[0].name);
  const added = await withTenant(
    { tenantId: SEED_TENANT_ID, userId: sabarmatiOwner },
    async (tx) => {
      const tenantId = SEED_TENANT_ID;
      const ctx = asOwner(tenantId, sabarmatiOwner);
      if (token)
        await addPartnerLink(tx, ctx, seedActor(tenantId), {
          link: token,
          label: "Shreeji Skyview · Shreeji Developers",
        });
      const [has] = await tx.select({ id: inventoryShares.id }).from(inventoryShares).limit(1);
      if (has) return Boolean(token);
      const [skyline] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.name, "Sabarmati Skyline"))
        .limit(1);
      if (!skyline) return Boolean(token);
      const { id: shareId } = await createInventoryShare(
        tx,
        ctx,
        seedActor(tenantId),
        {
          projectId: skyline.id,
          partnerName: "Navrangpura Homes",
          days: 90,
          showPrices: false,
          allowHolds: true,
        },
        "https://crm.homediza.com",
      );
      const [free] = await tx
        .select({ id: units.id })
        .from(units)
        .where(and(eq(units.projectId, skyline.id), eq(units.status, "available")))
        .orderBy(units.unitNumber)
        .limit(1);
      if (free)
        await tx.insert(partnerHoldRequests).values({
          id: uuidv7(),
          tenantId,
          shareId,
          unitId: free.id,
          requesterName: "Kiran Desai",
          requesterFirm: "Navrangpura Homes",
          hours: 48,
          note: "Buyer visiting on Saturday morning",
        });
      return true;
    },
  );
  if (added) console.log("Added shared live inventory: Shreeji Developers and partner links.");
}

async function seedMandates() {
  const ids = {} as Record<SeedUserKey, string>;
  for (const u of SEED_USERS) ids[u.key] = await ensureUser(u.email, u.name);
  const tenantId = SEED_TENANT_ID;
  const added = await withTenant({ tenantId, userId: ids.owner }, async (tx) => {
    const [has] = await tx.select({ id: mandates.id }).from(mandates).limit(1);
    if (has) return false;
    const ctx = {
      userId: ids.owner,
      role: "owner" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("owner", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId: ids.owner, kind: "system", requestId: "seed" };
    const proj = async (name: string) =>
      (await tx.select({ id: projects.id }).from(projects).where(eq(projects.name, name)))[0]?.id;
    const today = istDateKey(new Date());
    const skyline = await proj("Sabarmati Skyline");
    if (skyline) {
      const { id } = await createMandate(tx, ctx, actor, {
        projectId: skyline,
        kind: "exclusive",
        startsOn: `${financialYear(new Date()).slice(0, 4)}-04-01`,
        endsOn: addDays(today, 24),
        targetUnits: 12,
        targetValue: 24_00_00_000_00n,
        commissionSlabs: [
          { fromUnit: 1, percent: "2.5" },
          { fromUnit: 6, percent: "3" },
          { fromUnit: 11, percent: "3.5" },
        ],
        notes: "Exclusive for Motera launch. Extension talks with the developer due this month.",
      });
      const block = await tx
        .select({ id: units.id })
        .from(units)
        .where(
          and(
            eq(units.projectId, skyline),
            eq(units.listingKind, "primary"),
            eq(units.status, "available"),
          ),
        )
        .orderBy(units.floor, units.unitNumber)
        .limit(6);
      await setMandateUnits(tx, actor, { mandateId: id, unitIds: block.map((u) => u.id) });
    }
    const stadium = await proj("Stadium View Residency");
    if (stadium)
      await createMandate(tx, ctx, actor, {
        projectId: stadium,
        kind: "non_exclusive",
        startsOn: addDays(today, 20),
        endsOn: addDays(today, 385),
        targetUnits: 8,
        commissionSlabs: [{ fromUnit: 1, percent: "2" }],
      });
    return true;
  });
  if (added)
    console.log(
      "Added developer mandates: an exclusive Sabarmati Skyline mandate ending this month and a Stadium View mandate starting soon.",
    );
}

/**
 * M11 rentals and owner listings: two landlords (one also sells a resale flat) with rental homes in
 * Ahmedabad. Added once (checked by the owner's name), so this runs safely on a seeded demo.
 */
async function seedRentals() {
  const ids = {} as Record<SeedUserKey, string>;
  for (const u of SEED_USERS) ids[u.key] = await ensureUser(u.email, u.name);
  const tenantId = SEED_TENANT_ID;
  const added = await withTenant({ tenantId, userId: ids.owner }, async (tx) => {
    const ctx = {
      userId: ids.owner,
      role: "owner" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("owner", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId: ids.owner, kind: "system", requestId: "seed" };
    const owners = [
      {
        name: "Hemant Vyas",
        phone: "+917000000301",
        city: "Ahmedabad",
        homes: [
          {
            listingKind: "rental" as const,
            unitNumber: "B-604",
            society: "Shilp Residency",
            locality: "Prahlad Nagar",
            bhk: "3",
            carpetSqft: "1450",
            rent: "38000",
            deposit: "1.5 L",
            maintenance: "3500",
            furnishing: "semi_furnished" as const,
          },
          {
            listingKind: "resale" as const,
            unitNumber: "C-202",
            society: "Shilp Residency",
            locality: "Prahlad Nagar",
            bhk: "2",
            carpetSqft: "980",
            price: "78 L",
            ageYears: "6",
          },
        ],
      },
      {
        name: "Sunita Mehta",
        phone: "+917000000302",
        city: "Ahmedabad",
        homes: [
          {
            listingKind: "rental" as const,
            unitNumber: "A-1102",
            society: "Orchid Heights",
            locality: "Bodakdev",
            bhk: "2",
            carpetSqft: "1050",
            rent: "26000",
            deposit: "80000",
            maintenance: "2500",
            furnishing: "furnished" as const,
          },
          {
            listingKind: "rental" as const,
            unitNumber: "12",
            society: "Shyam Bungalows",
            locality: "Thaltej",
            bhk: "4",
            carpetSqft: "2600",
            rent: "75000",
            deposit: "3 L",
            furnishing: "unfurnished" as const,
          },
        ],
      },
    ];
    const out: string[] = [];
    for (const o of owners) {
      const [exists] = await tx
        .select({ id: contacts.id })
        .from(contacts)
        .where(and(eq(contacts.name, o.name), sql`${contacts.ownerSince} IS NOT NULL`))
        .limit(1);
      if (exists) continue;
      const r = await createOwner(tx, ctx, actor, {
        name: o.name,
        phone: o.phone,
        email: null,
        city: o.city,
        consent: { source: "call", confirmed: true },
      });
      for (const h of o.homes) {
        const unit = unitInput.parse({
          propertyType: h.bhk === "4" ? "villa" : "apartment",
          city: "Ahmedabad",
          ...h,
          availableFrom: h.listingKind === "rental" ? istDateKey(new Date()) : "",
        });
        await saveUnit(tx, ctx, actor, null, { ...unit, ownerId: r.ownerId });
      }
      out.push(o.name);
    }
    // People looking to rent: one still searching (so "Homes that fit" shows rentals) and one
    // already living in B-604 on a lease that ends soon (so the renewal nudge shows).
    const rentLead = async (
      name: string,
      phone: string,
      min: bigint,
      max: bigint,
      localities: string[],
    ) => {
      const [has] = await tx
        .select({ id: contacts.id })
        .from(contacts)
        .where(eq(contacts.name, name))
        .limit(1);
      if (has) return null;
      const by = ids.agent;
      const pipeline = await ensureDefaultPipeline(tx, tenantId);
      const stage = pipeline.stages.find((x) => x.category === "open")!;
      const e164 = normalizePhone(phone)!;
      const contactId = await insertContact(tx, tenantId, by, {
        name,
        phone: e164,
        altPhone: null,
        email: null,
        pan: null,
        aadhaarLast4: null,
        language: null,
        city: "Ahmedabad",
      });
      await recordConsents(
        tx,
        tenantId,
        contactId,
        by,
        { source: "walk_in", purposes: ["servicing"] },
        { via: "seed" },
      );
      const leadId = uuidv7();
      await tx.insert(leads).values({
        id: leadId,
        tenantId,
        contactId,
        pipelineId: pipeline.id,
        stageId: stage.id,
        ownerId: by,
        createdBy: by,
        source: "walk_in",
        purpose: "rent",
        budgetMinPaise: min,
        budgetMaxPaise: max,
        bhk: [2, 3],
        propertyTypes: ["apartment"],
        localities,
        possessionTimeline: "immediate",
      });
      const seedActor: AuditActor = { tenantId, userId: by, kind: "user", requestId: "seed" };
      await record(tx, seedActor, {
        action: "contact.create",
        entityType: "contact",
        entityId: contactId,
        after: { name, phone: maskPhone(e164) },
      });
      await record(tx, seedActor, {
        action: "lead.create",
        entityType: "lead",
        entityId: leadId,
        after: { purpose: "rent", source: "walk_in" },
      });
      out.push(name);
      return leadId;
    };
    await rentLead("Kavya Trivedi", "+917000000311", 25_000_00n, 40_000_00n, [
      "Bodakdev",
      "Prahlad Nagar",
    ]);
    const tenantLeadId = await rentLead("Arjun Nair", "+917000000312", 30_000_00n, 40_000_00n, [
      "Prahlad Nagar",
    ]);
    if (tenantLeadId) {
      const [home] = await tx
        .select({ id: units.id })
        .from(units)
        .where(and(eq(units.unitNumber, "B-604"), eq(units.listingKind, "rental")))
        .limit(1);
      if (home) {
        // Started 10 months ago on 11 months: ends in about a month.
        const start = new Date();
        start.setMonth(start.getMonth() - 10);
        await createLease(tx, ctx, actor, {
          unitId: home.id,
          leadId: tenantLeadId,
          startOn: istDateKey(start),
          months: 11,
          lockInMonths: 6,
          noticeMonths: 1,
          rent: 38_000_00n,
          deposit: 1_50_000_00n,
          escalationPct: 5,
          brokerageOwner: 19_000_00n,
          brokerageTenant: 19_000_00n,
          notes: null,
          rentReminders: true,
        });
        out.push("a lease on B-604");
      }
    }
    return out;
  });
  if (added.length) console.log(`Owners and rentals: added ${added.join(", ")}.`);
}

/**
 * Phase 1 gap fixes: visit reminder and thank-you WhatsApp templates, a "Visit done, no feedback"
 * smart list with one such visit, home-loan details and a tentative booking, and a file field on
 * bookings. Each piece is added once (checked by name), so this runs safely on a seeded demo.
 */
async function seedPhase1Gaps() {
  const ids = {} as Record<SeedUserKey, string>;
  for (const u of SEED_USERS) ids[u.key] = await ensureUser(u.email, u.name);
  const tenantId = SEED_TENANT_ID;
  const added = await withTenant({ tenantId, userId: ids.owner }, async (tx) => {
    const owner = {
      userId: ids.owner,
      role: "owner" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("owner", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId: ids.owner, kind: "system", requestId: "seed" };
    const out: string[] = [];
    const sample = async (label: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
        out.push(label);
      } catch (e) {
        if (!(e instanceof ValidationError || e instanceof NotFoundError)) throw e;
        console.warn(`Skipped sample ${label}: ${e.message}`);
      }
    };
    const leadOf = async (name: string) =>
      (
        await tx
          .select({ id: leads.id })
          .from(leads)
          .innerJoin(contacts, eq(contacts.id, leads.contactId))
          .where(eq(contacts.name, name))
          .limit(1)
      )[0];

    const templates = [
      {
        name: "visit_reminder",
        label: "Site visit reminder",
        category: "utility" as const,
        body: "Hi {{1}}, a reminder of your visit to {{2}} tomorrow at {{3}}. {{4}} will meet you there. Reply here if you need to change the time.",
        variables: [
          { field: "lead.first_name" as const, fallback: "there" },
          { field: "project.name" as const, fallback: "the project" },
          { field: "visit.time" as const, fallback: null },
          { field: "agent.name" as const, fallback: "Our team" },
        ],
      },
      {
        name: "visit_thank_you",
        label: "Thanks for visiting",
        category: "utility" as const,
        body: "Hi {{1}}, thank you for visiting {{2}} today. I hope you liked it. Any questions on price, floor plans or loans? Just reply here. {{3}}",
        variables: [
          { field: "lead.first_name" as const, fallback: "there" },
          { field: "project.name" as const, fallback: "the project" },
          { field: "agent.name" as const, fallback: null },
        ],
      },
    ];
    for (const v of templates) {
      const [has] = await tx
        .select({ id: messageTemplates.id })
        .from(messageTemplates)
        .where(eq(messageTemplates.name, v.name))
        .limit(1);
      if (has) continue;
      const id = uuidv7();
      await tx.insert(messageTemplates).values({ id, tenantId, createdBy: ids.owner, ...v });
      await record(tx, actor, {
        action: "template.create",
        entityType: "message_template",
        entityId: id,
        after: { name: v.name, label: v.label },
      });
      out.push(`template ${v.name}`);
    }

    const [list] = await tx
      .select({ id: smartLists.id })
      .from(smartLists)
      .where(eq(smartLists.name, "Visit done, no feedback"))
      .limit(1);
    if (!list) {
      await tx.insert(smartLists).values({
        id: uuidv7(),
        tenantId,
        userId: null,
        name: "Visit done, no feedback",
        filters: { followup: "no_feedback" },
        createdBy: ids.owner,
      });
      out.push("smart list");
      const manish = await leadOf("Manish Agarwal");
      const skyline = (
        await tx
          .select({ id: projects.id })
          .from(projects)
          .where(eq(projects.name, "Sabarmati Skyline"))
      )[0]?.id;
      if (manish)
        await sample("done visit without feedback", async () => {
          const { id } = await scheduleVisit(tx, owner, actor, manish.id, {
            scheduledAt: parseIstLocal(toIstLocal(new Date(Date.now() - 26 * 3_600_000)))!,
            durationMinutes: 45,
            projectId: skyline ?? null,
            agentId: ids.agent,
            pickup: false,
            pickupAddress: null,
            pickupAt: null,
            pickupNote: null,
          });
          await setVisitStatus(tx, owner, actor, id, {
            status: "done",
            interest: "hot",
            liked: [],
            concerns: [],
            nextStep: null,
            rating: null,
            feedback: null,
          });
        });
    }

    // Home-loan details on the Kiran Chauhan booking.
    const [kiranBooking] = await tx
      .select({ id: bookings.id, loanBank: bookings.loanBank })
      .from(bookings)
      .innerJoin(leads, eq(leads.id, bookings.leadId))
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(eq(contacts.name, "Kiran Chauhan"))
      .limit(1);
    if (kiranBooking && !kiranBooking.loanBank) {
      await tx
        .update(bookings)
        .set({
          loanBank: "State Bank of India",
          loanAmountPaise: 1_20_00_000_00n,
          loanStatus: "applied",
        })
        .where(eq(bookings.id, kiranBooking.id));
      await record(tx, actor, {
        action: "booking.update",
        entityType: "booking",
        entityId: kiranBooking.id,
        after: { loanBank: "State Bank of India", loanStatus: "applied" },
      });
      out.push("home loan on Kiran's booking");
    }

    // A tentative booking waiting 4 days, so the daily reminder has something to say.
    const [tentative] = await tx
      .select({ id: bookings.id })
      .from(bookings)
      .where(eq(bookings.stage, "tentative"))
      .limit(1);
    const priya = await leadOf("Priya Soni");
    const visat = (
      await tx.select({ id: projects.id }).from(projects).where(eq(projects.name, "Visat Heights"))
    )[0]?.id;
    const [unit] = visat
      ? await tx
          .select({ id: units.id, pricePaise: units.pricePaise })
          .from(units)
          .where(and(eq(units.projectId, visat), eq(units.status, "available")))
          .orderBy(units.unitNumber)
          .limit(1)
      : [];
    if (!tentative && priya && unit)
      await sample("tentative booking for Priya", async () => {
        const today = istDateKey(new Date());
        const { id } = await createBooking(tx, owner, actor, {
          leadId: priya.id,
          unitId: unit.id,
          bookedOn: addDays(today, -4),
          agreementValue: unit.pricePaise ?? 85_00_000_00n,
          ownerId: ids.agent,
          notes: "Token by cheque; waiting for the loan pre-approval before confirming.",
          tokenAmount: 51_000_00n,
          tokenMode: "cheque",
          tokenReference: "Chq …0193",
          tentative: true,
        });
        await tx
          .update(bookings)
          .set({ createdAt: new Date(Date.now() - 4 * 86_400_000) })
          .where(eq(bookings.id, id));
      });

    const [fileField] = await tx
      .select({ id: customFieldDefs.id })
      .from(customFieldDefs)
      .where(and(eq(customFieldDefs.entity, "booking"), eq(customFieldDefs.type, "file")))
      .limit(1);
    if (!fileField)
      await sample("file field on bookings", () =>
        saveFieldDef(tx, owner, actor, {
          entity: "booking",
          label: "Allotment letter",
          type: "file",
          options: [],
          required: false,
        }),
      );
    return out;
  });
  if (added.length) console.log(`Added Phase 1 extras: ${added.join(", ")}.`);
}

async function seedReports() {
  const ids = {} as Record<SeedUserKey, string>;
  for (const u of SEED_USERS) ids[u.key] = await ensureUser(u.email, u.name);
  const tenantId = SEED_TENANT_ID;
  const made = await withTenant({ tenantId, userId: ids.owner }, async (tx) => {
    const [has] = await tx.select({ id: customFieldDefs.id }).from(customFieldDefs).limit(1);
    if (has) return false;
    const owner = {
      userId: ids.owner,
      role: "owner" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("owner", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId: ids.owner, kind: "system", requestId: "seed" };
    const fields = [
      { entity: "lead", label: "Home loan needed", type: "boolean" },
      {
        entity: "lead",
        label: "Preferred floor",
        type: "select",
        options: ["Low (1–4)", "Middle (5–10)", "High (11+)"],
      },
      {
        entity: "lead",
        label: "Purpose",
        type: "select",
        options: ["Self use", "Investment", "Rental income"],
      },
      { entity: "lead", label: "Move-in by", type: "date" },
      {
        entity: "project",
        label: "Parking",
        type: "multiselect",
        options: ["Covered", "Open", "EV charging"],
      },
      {
        entity: "booking",
        label: "Loan bank",
        type: "select",
        options: ["SBI", "HDFC", "ICICI", "Bank of Baroda", "Self funded"],
      },
    ] as const;
    for (const f of fields)
      await saveFieldDef(tx, owner, actor, {
        entity: f.entity,
        label: f.label,
        type: f.type,
        options: "options" in f ? [...f.options] : [],
        required: false,
      });
    // Fill a few leads so the custom-field report has something to show.
    const some = await tx
      .select({ id: leads.id })
      .from(leads)
      .where(sql`${leads.deletedAt} is null`)
      .orderBy(leads.createdAt)
      .limit(12);
    const floors = ["Low (1–4)", "Middle (5–10)", "High (11+)"];
    const purposes = ["Self use", "Investment", "Self use", "Rental income"];
    for (const [i, l] of some.entries())
      await tx
        .update(leads)
        .set({
          custom: {
            home_loan_needed: i % 3 !== 0,
            preferred_floor: floors[i % 3]!,
            purpose: purposes[i % 4]!,
          },
        })
        .where(eq(leads.id, l.id));
    const [b] = await tx.select({ id: bookings.id }).from(bookings).limit(1);
    if (b)
      await tx
        .update(bookings)
        .set({ custom: { loan_bank: "HDFC" } })
        .where(eq(bookings.id, b.id));
    const [p] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.name, "Sabarmati Skyline"));
    if (p)
      await tx
        .update(projects)
        .set({ custom: { parking: ["Covered", "EV charging"] } })
        .where(eq(projects.id, p.id));
    const reportId = uuidv7();
    await tx.insert(savedReports).values({
      id: reportId,
      tenantId,
      name: "Leads by source this year",
      entity: "leads",
      spec: {
        groupBy: "source",
        measure: "count",
        from: `${financialYear(new Date()).slice(0, 4)}-04-01`,
      },
      userId: null,
      createdBy: ids.owner,
    });
    await record(tx, actor, {
      action: "report.create",
      entityType: "saved_report",
      entityId: reportId,
      after: { name: "Leads by source this year", entity: "leads", shared: true },
    });
    return true;
  });
  if (made)
    console.log(
      "Added custom fields (home loan, preferred floor, purpose, loan bank) and a shared report.",
    );
}

async function seedDataRequests() {
  const ids = {} as Record<SeedUserKey, string>;
  for (const u of SEED_USERS) ids[u.key] = await ensureUser(u.email, u.name);
  const tenantId = SEED_TENANT_ID;
  const made = await withTenant({ tenantId, userId: ids.owner }, async (tx) => {
    const [has] = await tx.select({ id: dataRequests.id }).from(dataRequests).limit(1);
    if (has) return false;
    const [lead] = await tx
      .select({ id: leads.id })
      .from(leads)
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .where(eq(contacts.name, "Sneha Kapadia"))
      .limit(1);
    if (!lead) return false;
    const owner = {
      userId: ids.owner,
      role: "owner" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("owner", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId: ids.owner, kind: "system", requestId: "seed" };
    await createDataRequest(tx, owner, actor, {
      kind: "access",
      channel: "email",
      receivedOn: istDateKey(new Date()),
      leadId: lead.id,
      details: "Asked what we hold about her before she books.",
    });
    return true;
  });
  if (made) console.log("Added a sample data request (Sneha Kapadia asked to see her data).");
}

/** Sabarmati is a paying customer: one paid month on the stand-in (stub) provider, with its invoice. */
async function seedBilling() {
  const tenantId = SEED_TENANT_ID;
  const made = await withTenant({ tenantId }, async (tx) => {
    const sub = await ensureSubscription(tx, tenantId);
    if ((await listInvoices(tx)).length) return false;
    const now = new Date();
    const start = new Date(now.getTime() - 10 * 86_400_000);
    const end = addMonth(start);
    const snap = await firmSnapshot(tx, tenantId);
    const inv = await issuePaidInvoice(tx, {
      tenantId,
      sub,
      snap,
      periodStart: start,
      periodEnd: end,
      provider: "stub",
      paymentId: `seed_${tenantId}`,
      now: start,
    });
    await updateSubscription(tx, tenantId, {
      status: "active",
      currentPeriodEnd: end,
      seats: snap.seats,
      trialEndsAt: start,
    });
    const actor: AuditActor = { tenantId, userId: null, kind: "system", requestId: "seed" };
    await record(tx, actor, {
      action: "billing.pay",
      entityType: "subscription",
      entityId: tenantId,
      after: { invoice: inv.number, seats: snap.seats, paidThrough: istDateKey(end) },
    });
    return true;
  });
  if (made)
    console.log("Added a paid plan for Sabarmati Realty with one GST invoice from Homediza.");
}

/**
 * A fictional platform admin. platform_admins is written only by the owner role, so this step needs
 * MIGRATION_DATABASE_URL (set locally and by `pnpm deploy:db --seed`); without it, it is skipped.
 */
async function seedPlatformAdmin() {
  const id = await ensureUser(SEED_PLATFORM_USER.email, SEED_PLATFORM_USER.name);
  await maybeSetPassword(id);
  if (!process.env.MIGRATION_DATABASE_URL) {
    console.warn("MIGRATION_DATABASE_URL is not set: skipped the sample platform admin.");
    return;
  }
  await setPlatformAdmin(SEED_PLATFORM_USER.email);
  console.log(`${SEED_PLATFORM_USER.email} can open /platform (all firms and their plans).`);
}

async function seedInventory() {
  const ids = {} as Record<SeedUserKey, string>;
  for (const u of SEED_USERS) ids[u.key] = await ensureUser(u.email, u.name);
  const tenantId = SEED_TENANT_ID;
  const done = await withTenant({ tenantId, userId: ids.owner }, async (tx) => {
    const [{ n }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(towers)) as [
      { n: number },
    ];
    if (n > 0) return false;
    const owner = {
      userId: ids.owner,
      role: "owner" as Role,
      teamIds: [] as string[],
      permissions: resolvePermissions("owner", [], []),
      tenantId,
    };
    const actor: AuditActor = { tenantId, userId: ids.owner, kind: "system", requestId: "seed" };
    const projectId = async (name: string) =>
      (await tx.select({ id: projects.id }).from(projects).where(eq(projects.name, name)))[0]?.id;

    const plans = [
      {
        name: "Sabarmati Skyline",
        description:
          "Twin 14-storey towers beside the Motera stadium road, with large 3 and 4 BHK homes, a rooftop sky lounge and a two-level clubhouse.",
        address: "Near Motera Stadium Road, Motera, Ahmedabad 380005",
        amenities: [
          "clubhouse",
          "pool",
          "gym",
          "garden",
          "kids_play",
          "security",
          "power_backup",
          "lift",
          "ev_charging",
          "Rooftop sky lounge",
        ],
        towers: ["A", "B"],
        floors: 14,
        layout: [
          { bhk: 3, carpet: 1650, superArea: 2310, facing: "east" },
          { bhk: 3, carpet: 1680, superArea: 2350, facing: "north_east" },
          { bhk: 4, carpet: 2280, superArea: 3190, facing: "west" },
          { bhk: 4, carpet: 2320, superArea: 3250, facing: "south" },
        ],
        sheet: {
          name: "Launch price",
          baseRate: "10500",
          floorRise: "40",
          floorRiseFrom: 5,
          charges: [
            { label: "PLC (stadium view)", kind: "per_sqft" as const, amount: "200" },
            { label: "Covered parking", kind: "fixed" as const, amount: "4 L" },
            { label: "Club membership", kind: "fixed" as const, amount: "2.5 L" },
          ],
        },
      },
      {
        name: "Visat Heights",
        description:
          "Value 2 and 3 BHK homes on the Visat–Gandhinagar highway, five minutes from Chandkheda metro.",
        address: "Visat–Gandhinagar Highway, Chandkheda, Ahmedabad 382424",
        amenities: [
          "garden",
          "kids_play",
          "gym",
          "security",
          "cctv",
          "lift",
          "parking",
          "temple",
          "senior_corner",
        ],
        towers: ["A"],
        floors: 12,
        layout: [
          { bhk: 2, carpet: 1000, superArea: 1400, facing: "east" },
          { bhk: 2, carpet: 1020, superArea: 1430, facing: "west" },
          { bhk: 3, carpet: 1320, superArea: 1850, facing: "north_east" },
          { bhk: 3, carpet: 1350, superArea: 1890, facing: "south_east" },
        ],
        sheet: {
          name: "Festive offer",
          baseRate: "7200",
          floorRise: "20",
          floorRiseFrom: 4,
          charges: [{ label: "Covered parking", kind: "fixed" as const, amount: "2.5 L" }],
        },
      },
    ];
    let unitCount = 0;
    const demoStatus = new Map<"sold" | "booked" | "blocked", string[]>([
      ["sold", []],
      ["booked", []],
      ["blocked", []],
    ]);
    for (const plan of plans) {
      const pid = await projectId(plan.name);
      if (!pid) continue;
      await tx
        .update(projects)
        .set({ description: plan.description, address: plan.address, amenities: plan.amenities })
        .where(eq(projects.id, pid));
      for (const [ti, name] of plan.towers.entries()) {
        const towerId = uuidv7();
        await tx.insert(towers).values({
          id: towerId,
          tenantId,
          projectId: pid,
          name,
          totalFloors: plan.floors,
          position: ti,
        });
        for (let floor = 1; floor <= plan.floors; floor++) {
          for (const [i, l] of plan.layout.entries()) {
            const k = floor * 4 + i + ti * 3;
            // Lower floors sell first; a few booked, blocked and on hold for the demo.
            const status =
              floor <= 2 || k % 11 === 0
                ? ("sold" as const)
                : k % 9 === 0
                  ? ("booked" as const)
                  : k % 17 === 0
                    ? ("blocked" as const)
                    : ("available" as const);
            const unitId = uuidv7();
            if (status !== "available") demoStatus.get(status)!.push(unitId);
            await tx.insert(units).values({
              id: unitId,
              tenantId,
              projectId: pid,
              towerId,
              unitNumber: `${name}-${floor}0${i + 1}`,
              floor,
              bhk: l.bhk,
              propertyType: "apartment",
              carpetSqft: l.carpet,
              superSqft: l.superArea,
              facing: l.facing as Facing,
              createdBy: ids.owner,
            });
            unitCount++;
          }
        }
      }
      await savePriceSheet(tx, owner, actor, pid, null, {
        name: plan.sheet.name,
        effectiveFrom: "2026-10-01",
        basis: "carpet",
        baseRate: parseINR(plan.sheet.baseRate)!,
        floorRise: parseINR(plan.sheet.floorRise)!,
        floorRiseFrom: plan.sheet.floorRiseFrom,
        charges: plan.sheet.charges.map((c) => ({
          label: c.label,
          kind: c.kind,
          amount: parseINR(c.amount)!,
        })),
        gst: 500,
        stampDuty: 490,
      });
      await applyPriceSheet(tx, actor, pid);
    }
    // Statuses go on after pricing, so sold and booked units also carry their launch price.
    for (const [status, unitIds] of demoStatus)
      if (unitIds.length) await tx.update(units).set({ status }).where(inArray(units.id, unitIds));
    // One unit on hold by the agent for a family visiting at the weekend.
    const [heldUnit] = await tx
      .select({ id: units.id, projectId: units.projectId })
      .from(units)
      .where(and(eq(units.unitNumber, "A-702"), eq(units.status, "available")))
      .limit(1);
    if (heldUnit)
      await tx
        .update(units)
        .set({
          status: "hold",
          holdBy: ids.agent,
          holdUntil: new Date(Date.now() + 36 * 3_600_000),
          holdNote: "Family visiting on Sunday",
        })
        .where(eq(units.id, heldUnit.id));
    for (const plan of plans) {
      const pid = await projectId(plan.name);
      if (pid) await refreshProjectSummary(tx, pid);
    }
    await tx.insert(units).values({
      id: uuidv7(),
      tenantId,
      listingKind: "resale",
      unitNumber: "B-402",
      society: "Shivalik Greens",
      locality: "Chandkheda",
      city: "Ahmedabad",
      floor: 4,
      bhk: 3,
      propertyType: "apartment",
      carpetSqft: 1150,
      superSqft: 1610,
      facing: "east",
      pricePaise: parseINR("78 L"),
      ageYears: 6,
      parkings: 1,
      notes: "Owner relocating to Pune; semi-furnished, garden-facing.",
      createdBy: ids.owner,
    });
    await record(tx, actor, {
      action: "unit.import",
      entityType: "tenant",
      entityId: tenantId,
      after: { seed: true, units: unitCount + 1 },
    });
    return true;
  });
  if (done) console.log("Added inventory: towers, units, price sheets and a resale flat.");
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
    await seedFollowups();
    await seedInventory();
    await seedMatching();
    await seedBookings();
    await seedReports();
    await seedPhase1Gaps();
    await seedRentals();
    await seedMandates();
    await seedWorkflows();
    await seedSharing();
    await seedChannelPartners();
    await seedBuyerPortal();
    await seedCollections();
    await seedTargets();
    await seedCampaigns();
    await seedLoans();
    await seedQuotes();
    await seedPapers();
    await seedInbox();
    await seedPortals();
    await seedVisitDay();
    await seedDigest();
    await seedCalendar();
    await seedHandover();
    await seedDuplicates();
    await seedWinback();
    await seedPriceNews();
    await seedReferrals();
    await seedPossession();
    await seedEoi();
    await seedCallQueue();
    await seedConstruction();
    await seedResale();
    await seedFinance();
    await seedHandover();
    await seedCalendar();
    await seedScores();
    await seedDataRequests();
    await seedBilling();
    await seedPlatformAdmin();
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
  await seedFollowups();
  await seedInventory();
  await seedMatching();
  await seedBookings();
  await seedReports();
  await seedPhase1Gaps();
  await seedRentals();
  await seedMandates();
  await seedWorkflows();
  await seedSharing();
  await seedChannelPartners();
  await seedBuyerPortal();
  await seedCollections();
  await seedTargets();
  await seedCampaigns();
  await seedLoans();
  await seedQuotes();
  await seedPapers();
  await seedInbox();
  await seedPortals();
  await seedVisitDay();
  await seedDigest();
  await seedDuplicates();
  await seedWinback();
  await seedPriceNews();
  await seedReferrals();
  await seedPossession();
  await seedEoi();
  await seedCallQueue();
  await seedConstruction();
  await seedResale();
  await seedFinance();
  await seedScores();
  await seedDataRequests();
  await seedBilling();
  await seedPlatformAdmin();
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
