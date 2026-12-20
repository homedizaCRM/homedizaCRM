import "server-only";
import { latestByUnit, leasesForOwner, tenantLeadOptions } from "./leases";
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { blindIndex, decryptOptional } from "@/server/crypto";
import { consents, contacts, projects, units } from "@/server/db/schema";
import { effectiveStatus } from "@/server/domain/inventory";
import { F, phoneView } from "@/server/domain/leads";
import { getVisibleOwner, liveOwners } from "@/server/domain/owners";
import { defineQuery } from "@/server/ops/define";
import { can, canSaveListing } from "@/server/policy";
import { normalizePhone } from "@/lib/phone";

const PAGE = 50;

/** One owner's homes, newest first. Project name only for context; no buyer data. */
const listingColumns = {
  id: units.id,
  listingKind: units.listingKind,
  status: effectiveStatus,
  unitNumber: units.unitNumber,
  projectId: units.projectId,
  projectName: projects.name,
  society: units.society,
  locality: units.locality,
  city: units.city,
  floor: units.floor,
  bhk: units.bhk,
  propertyType: units.propertyType,
  carpetSqft: units.carpetSqft,
  superSqft: units.superSqft,
  facing: units.facing,
  pricePaise: units.pricePaise,
  rentPaise: units.rentPaise,
  depositPaise: units.depositPaise,
  maintenancePaise: units.maintenancePaise,
  furnishing: units.furnishing,
  availableFrom: units.availableFrom,
  ageYears: units.ageYears,
  parkings: units.parkings,
  notes: units.notes,
};

// ---- List -------------------------------------------------------------------------------------------

export const ownerList = defineQuery({
  name: "owners.list",
  auth: "tenant",
  permission: "owner.read",
  input: z.object({
    q: z.string().trim().max(60).optional(),
    page: z.coerce.number().int().min(1).max(500).default(1),
  }),
  probe: () => [{}, { q: "Landlord" }],
  handler: async ({ tx, ctx, input }) => {
    const where: (SQL | undefined)[] = [liveOwners(ctx)];
    if (input.q) {
      const digits = input.q.replace(/\D/g, "");
      const phone = digits.length >= 6 ? normalizePhone(input.q) : null;
      if (phone) {
        const h = blindIndex(ctx.tenantId, "phone", phone);
        where.push(or(eq(contacts.phoneHash, h), eq(contacts.altPhoneHash, h)));
      } else {
        const like = `%${input.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
        where.push(or(ilike(contacts.name, like), ilike(contacts.city, like)));
      }
    }
    const rows = await tx
      .select({
        id: contacts.id,
        name: contacts.name,
        city: contacts.city,
        phoneEnc: contacts.phoneEnc,
        ownerSince: contacts.ownerSince,
      })
      .from(contacts)
      .where(and(...where))
      .orderBy(desc(contacts.ownerSince))
      .limit(PAGE + 1)
      .offset((input.page - 1) * PAGE);
    const page = rows.slice(0, PAGE);
    const counts = page.length
      ? await tx
          .select({
            ownerId: units.ownerId,
            kind: units.listingKind,
            status: effectiveStatus,
            n: sql<number>`count(*)::int`,
          })
          .from(units)
          .where(
            inArray(
              units.ownerId,
              page.map((r) => r.id),
            ),
          )
          .groupBy(units.ownerId, units.listingKind, effectiveStatus)
      : [];
    const items = [];
    for (const r of page) {
      const mine = counts.filter((c) => c.ownerId === r.id);
      const sum = (f: (c: (typeof mine)[number]) => boolean) =>
        mine.filter(f).reduce((a, c) => a + c.n, 0);
      items.push({
        id: r.id,
        name: r.name,
        city: r.city,
        ownerSince: r.ownerSince!,
        phone: phoneView(ctx, await decryptOptional(tx, ctx.tenantId, F.phone, r.phoneEnc)),
        rentals: sum((c) => c.kind === "rental"),
        resale: sum((c) => c.kind === "resale"),
        available: sum((c) => c.status === "available"),
      });
    }
    return {
      items,
      hasMore: rows.length > PAGE,
      page: input.page,
      can: { manage: can(ctx, "owner.manage") },
    };
  },
});
export type OwnerListItem = Awaited<ReturnType<typeof ownerList.run>>["items"][number];

// ---- Detail -----------------------------------------------------------------------------------------

export const ownerDetail = defineQuery({
  name: "owners.get",
  auth: "tenant",
  permission: "owner.read",
  input: z.object({ ownerId: z.uuid() }),
  probe: (b) => ({ ownerId: b.ownerContactId }),
  handler: async ({ tx, ctx, input }) => {
    const c = await getVisibleOwner(tx, ctx, input.ownerId);
    const listings = await tx
      .select(listingColumns)
      .from(units)
      .leftJoin(projects, eq(projects.id, units.projectId))
      .where(eq(units.ownerId, c.id))
      .orderBy(desc(units.createdAt));
    const consentRows = await tx
      .select({
        id: consents.id,
        purpose: consents.purpose,
        source: consents.source,
        grantedAt: consents.grantedAt,
        withdrawnAt: consents.withdrawnAt,
      })
      .from(consents)
      .where(eq(consents.contactId, c.id))
      .orderBy(desc(consents.grantedAt));
    const projectOptions = await tx
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(sql`${projects.archivedAt} IS NULL`)
      .orderBy(asc(projects.name));
    const email = await decryptOptional(tx, ctx.tenantId, F.email, c.emailEnc);
    const manage = can(ctx, "owner.manage") && canSaveListing(ctx, "rental");
    const leaseList = await leasesForOwner(tx, ctx, c.id);
    const current = latestByUnit(leaseList);
    return {
      owner: {
        id: c.id,
        name: c.name,
        city: c.city,
        ownerSince: c.ownerSince!,
        erased: Boolean(c.anonymizedAt),
        phone: phoneView(ctx, await decryptOptional(tx, ctx.tenantId, F.phone, c.phoneEnc)),
        hasEmail: Boolean(email),
      },
      listings: listings.map((l) => ({ ...l, lease: current.get(l.id) ?? null })),
      leases: leaseList,
      /** Open enquiries to sign a lease with; only for users who may record one. */
      tenantLeads:
        manage && listings.some((l) => l.listingKind === "rental")
          ? await tenantLeadOptions(tx, ctx)
          : [],
      consents: consentRows,
      projects: projectOptions,
      can: { manage },
    };
  },
});
export type OwnerDetail = Awaited<ReturnType<typeof ownerDetail.run>>;
export type OwnerListing = OwnerDetail["listings"][number];
