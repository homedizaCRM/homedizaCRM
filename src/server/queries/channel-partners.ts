import "server-only";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  bookings,
  channelPartnerPayouts,
  channelPartnerProfiles,
  channelPartnerRegistrations,
  contacts,
  leads,
  memberships,
  pipelineStages,
  projects,
  units,
  users,
} from "@/server/db/schema";
import { protectionDays, registrationState } from "@/server/domain/channel-partners";
import { getVisibleLead, leadVisible } from "@/server/domain/leads";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";
import { DEFAULT_PAYOUT_BPS, PAYOUT_STATUSES } from "@/lib/channel-partners";
import { financialYear } from "@/lib/format";

/** Whether each registration's buyer booked (a payout exists that was not cancelled). */
const bookedSql = sql<boolean>`EXISTS (SELECT 1 FROM channel_partner_payouts p WHERE p.registration_id = "channel_partner_registrations"."id" AND p.status <> 'cancelled')`;
const lostSql = sql<boolean>`EXISTS (SELECT 1 FROM leads l JOIN pipeline_stages s ON s.id = l.stage_id WHERE l.id = "channel_partner_registrations"."lead_id" AND s.category = 'lost')`;

// ---- The firm's side -------------------------------------------------------------------------------

/** Settings → Channel partners: the protection window and every partner with their numbers. */
export const channelPartnerList = defineQuery({
  name: "channelPartners.list",
  auth: "tenant",
  permission: "channel.manage",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx }) => {
    const now = new Date();
    const members = await tx
      .select({
        userId: memberships.userId,
        status: memberships.status,
        name: users.name,
        joinedAt: memberships.createdAt,
        firmName: channelPartnerProfiles.firmName,
        reraNumber: channelPartnerProfiles.reraNumber,
        payoutBps: channelPartnerProfiles.payoutBps,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .leftJoin(channelPartnerProfiles, eq(channelPartnerProfiles.userId, memberships.userId))
      .where(eq(memberships.role, "channel_partner"))
      .orderBy(users.name);
    const ids = members.map((m) => m.userId);
    const regs = ids.length
      ? await tx
          .select({
            partnerUserId: channelPartnerRegistrations.partnerUserId,
            total: sql<number>`count(*)::int`,
            protectedNow: sql<number>`count(*) FILTER (WHERE ${channelPartnerRegistrations.releasedAt} IS NULL AND ${channelPartnerRegistrations.protectedUntil} >= ${now} AND NOT ${bookedSql})::int`,
          })
          .from(channelPartnerRegistrations)
          .where(inArray(channelPartnerRegistrations.partnerUserId, ids))
          .groupBy(channelPartnerRegistrations.partnerUserId)
      : [];
    const pays = ids.length
      ? await tx
          .select({
            partnerUserId: channelPartnerPayouts.partnerUserId,
            booked: sql<number>`count(*) FILTER (WHERE ${channelPartnerPayouts.status} <> 'cancelled')::int`,
            duePaise: sql<string>`coalesce(sum(${channelPartnerPayouts.amountPaise}) FILTER (WHERE ${channelPartnerPayouts.status} = 'due'), 0)::text`,
          })
          .from(channelPartnerPayouts)
          .where(inArray(channelPartnerPayouts.partnerUserId, ids))
          .groupBy(channelPartnerPayouts.partnerUserId)
      : [];
    const r = new Map(regs.map((x) => [x.partnerUserId, x]));
    const p = new Map(pays.map((x) => [x.partnerUserId, x]));
    return {
      protectionDays: await protectionDays(tx),
      partners: members.map((m) => ({
        userId: m.userId,
        name: m.name,
        active: m.status === "active",
        joinedAt: m.joinedAt,
        firmName: m.firmName,
        reraNumber: m.reraNumber,
        payoutBps: m.payoutBps ?? DEFAULT_PAYOUT_BPS,
        hasProfile: m.firmName !== null,
        registered: r.get(m.userId)?.total ?? 0,
        protectedNow: r.get(m.userId)?.protectedNow ?? 0,
        booked: p.get(m.userId)?.booked ?? 0,
        duePaise: BigInt(p.get(m.userId)?.duePaise ?? "0"),
      })),
    };
  },
});
export type ChannelPartnerList = Awaited<ReturnType<typeof channelPartnerList.run>>;

/** Bookings → Partner payouts: what the firm owes partners, and what it has paid. */
export const channelPayoutList = defineQuery({
  name: "channelPayouts.list",
  auth: "tenant",
  permission: "channel.payout",
  input: z.object({ status: z.enum(PAYOUT_STATUSES).optional() }),
  probe: () => ({}),
  handler: async ({ tx, ctx, input }) => {
    const rows = await tx
      .select({
        id: channelPartnerPayouts.id,
        bookingId: channelPartnerPayouts.bookingId,
        partnerUserId: channelPartnerPayouts.partnerUserId,
        partnerName: users.name,
        firmName: channelPartnerProfiles.firmName,
        payoutBps: channelPartnerPayouts.payoutBps,
        amountPaise: channelPartnerPayouts.amountPaise,
        status: channelPartnerPayouts.status,
        paidOn: channelPartnerPayouts.paidOn,
        reference: channelPartnerPayouts.reference,
        createdAt: channelPartnerPayouts.createdAt,
        bookedOn: bookings.bookedOn,
        bookingStage: bookings.stage,
        agreementValuePaise: bookings.agreementValuePaise,
        projectName: projects.name,
        unitNumber: units.unitNumber,
      })
      .from(channelPartnerPayouts)
      .innerJoin(bookings, eq(bookings.id, channelPartnerPayouts.bookingId))
      .innerJoin(users, eq(users.id, channelPartnerPayouts.partnerUserId))
      .leftJoin(
        channelPartnerProfiles,
        eq(channelPartnerProfiles.userId, channelPartnerPayouts.partnerUserId),
      )
      .leftJoin(projects, eq(projects.id, bookings.projectId))
      .leftJoin(units, eq(units.id, bookings.unitId))
      .where(input.status ? eq(channelPartnerPayouts.status, input.status) : undefined)
      .orderBy(
        sql`CASE ${channelPartnerPayouts.status} WHEN 'due' THEN 0 WHEN 'paid' THEN 1 ELSE 2 END`,
        desc(channelPartnerPayouts.createdAt),
      )
      .limit(300);
    const fy = financialYear(new Date());
    const sum = (f: (r: (typeof rows)[number]) => boolean) =>
      rows.filter(f).reduce((a, r) => a + r.amountPaise, 0n);
    return {
      rows,
      totals: {
        duePaise: sum((r) => r.status === "due"),
        paidThisYearPaise: sum(
          (r) => r.status === "paid" && !!r.paidOn && financialYear(r.paidOn) === fy,
        ),
      },
      can: { pay: can(ctx, "channel.payout"), rate: can(ctx, "channel.manage") },
    };
  },
});
export type ChannelPayoutList = Awaited<ReturnType<typeof channelPayoutList.run>>;

/** The partner registration behind a lead's buyer, for the lead page. */
export const leadRegistration = defineQuery({
  name: "channelRegistrations.forLead",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => ({ leadId: b.leadId }),
  handler: async ({ tx, ctx, input }) => {
    const lead = await getVisibleLead(tx, ctx, input.leadId);
    // Partners see their own leads; the claim details are the firm's business.
    if (!can(ctx, "lead.update")) return null;
    const [r] = await tx
      .select({
        id: channelPartnerRegistrations.id,
        leadId: channelPartnerRegistrations.leadId,
        partnerName: users.name,
        firmName: channelPartnerProfiles.firmName,
        registeredAt: channelPartnerRegistrations.registeredAt,
        protectedUntil: channelPartnerRegistrations.protectedUntil,
        releasedAt: channelPartnerRegistrations.releasedAt,
        releaseReason: channelPartnerRegistrations.releaseReason,
        booked: bookedSql,
        lost: lostSql,
      })
      .from(channelPartnerRegistrations)
      .innerJoin(users, eq(users.id, channelPartnerRegistrations.partnerUserId))
      .leftJoin(
        channelPartnerProfiles,
        eq(channelPartnerProfiles.userId, channelPartnerRegistrations.partnerUserId),
      )
      .where(eq(channelPartnerRegistrations.contactId, lead.contactId))
      .orderBy(channelPartnerRegistrations.registeredAt)
      .limit(1);
    if (!r) return null;
    return {
      id: r.id,
      partnerName: r.partnerName,
      firmName: r.firmName,
      registeredAt: r.registeredAt,
      protectedUntil: r.protectedUntil,
      releaseReason: r.releaseReason,
      /** Registered on another lead of the same buyer. */
      viaOtherLead: r.leadId !== lead.id,
      state: registrationState(r, { booked: r.booked, lost: r.lost }),
      can: { manage: can(ctx, "channel.manage") },
    };
  },
});
export type LeadRegistration = Awaited<ReturnType<typeof leadRegistration.run>>;

// ---- The partner's own portal ----------------------------------------------------------------------

/** A channel partner's home: the buyers they registered and what they have earned. */
export const partnerHome = defineQuery({
  name: "channelPortal.home",
  auth: "tenant",
  permission: "channel.lead.register",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const regs = await tx
      .select({
        id: channelPartnerRegistrations.id,
        leadId: leads.id,
        buyer: contacts.name,
        stage: pipelineStages.name,
        stageTone: pipelineStages.tone,
        registeredAt: channelPartnerRegistrations.registeredAt,
        protectedUntil: channelPartnerRegistrations.protectedUntil,
        releasedAt: channelPartnerRegistrations.releasedAt,
        releaseReason: channelPartnerRegistrations.releaseReason,
        booked: bookedSql,
        lost: lostSql,
        visited: sql<boolean>`EXISTS (SELECT 1 FROM site_visits v WHERE v.lead_id = ${leads.id} AND v.status = 'done')`,
        project: sql<
          string | null
        >`(SELECT p.name FROM lead_projects lp JOIN projects p ON p.id = lp.project_id WHERE lp.lead_id = ${leads.id} ORDER BY p.name LIMIT 1)`,
      })
      .from(channelPartnerRegistrations)
      .innerJoin(leads, eq(leads.id, channelPartnerRegistrations.leadId))
      .innerJoin(contacts, eq(contacts.id, leads.contactId))
      .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
      .where(and(eq(channelPartnerRegistrations.partnerUserId, ctx.userId), leadVisible(ctx)))
      .orderBy(desc(channelPartnerRegistrations.registeredAt))
      .limit(500);
    const now = new Date();
    const buyers = regs.map((r) => ({
      id: r.id,
      leadId: r.leadId,
      buyer: r.buyer,
      stage: r.stage,
      stageTone: r.stageTone,
      project: r.project,
      visited: r.visited,
      registeredAt: r.registeredAt,
      protectedUntil: r.protectedUntil,
      releaseReason: r.releaseReason,
      state: registrationState(r, { booked: r.booked, lost: r.lost }, now),
    }));
    const payouts = await tx
      .select({
        id: channelPartnerPayouts.id,
        buyer: contacts.name,
        projectName: projects.name,
        unitNumber: units.unitNumber,
        bookedOn: bookings.bookedOn,
        payoutBps: channelPartnerPayouts.payoutBps,
        amountPaise: channelPartnerPayouts.amountPaise,
        status: channelPartnerPayouts.status,
        paidOn: channelPartnerPayouts.paidOn,
        reference: channelPartnerPayouts.reference,
      })
      .from(channelPartnerPayouts)
      .innerJoin(bookings, eq(bookings.id, channelPartnerPayouts.bookingId))
      .innerJoin(
        channelPartnerRegistrations,
        eq(channelPartnerRegistrations.id, channelPartnerPayouts.registrationId),
      )
      .innerJoin(contacts, eq(contacts.id, channelPartnerRegistrations.contactId))
      .leftJoin(projects, eq(projects.id, bookings.projectId))
      .leftJoin(units, eq(units.id, bookings.unitId))
      .where(eq(channelPartnerPayouts.partnerUserId, ctx.userId))
      .orderBy(desc(channelPartnerPayouts.createdAt))
      .limit(200);
    const [profile] = await tx
      .select()
      .from(channelPartnerProfiles)
      .where(eq(channelPartnerProfiles.userId, ctx.userId));
    const count = (s: string) => buyers.filter((b) => b.state === s).length;
    return {
      profile: {
        firmName: profile?.firmName ?? null,
        payoutBps: profile?.payoutBps ?? DEFAULT_PAYOUT_BPS,
      },
      protectionDays: await protectionDays(tx),
      kpi: {
        registered: buyers.length,
        protectedNow: count("protected"),
        visited: buyers.filter((b) => b.visited).length,
        booked: count("booked"),
        duePaise: payouts.filter((p) => p.status === "due").reduce((a, p) => a + p.amountPaise, 0n),
        paidPaise: payouts
          .filter((p) => p.status === "paid")
          .reduce((a, p) => a + p.amountPaise, 0n),
      },
      buyers,
      payouts,
    };
  },
});
export type PartnerHome = Awaited<ReturnType<typeof partnerHome.run>>;
