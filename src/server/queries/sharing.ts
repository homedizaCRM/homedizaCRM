import "server-only";
import { and, asc, desc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  inventoryShares,
  partnerHoldRequests,
  partnerLinks,
  units,
  users,
} from "@/server/db/schema";
import { getProjectRow } from "@/server/domain/inventory";
import { openLivePage, openPartnerLink, shareUrlFor } from "@/server/domain/sharing";
import { env } from "@/server/env";
import { defineQuery } from "@/server/ops/define";

// ---- Shared live inventory (M18) -------------------------------------------------------------------

/** A project's live links and the hold requests made through them (the sharing firm's view). */
export const projectSharing = defineQuery({
  name: "inventoryShares.forProject",
  auth: "tenant",
  permission: "inventory.share",
  input: z.object({ projectId: z.uuid() }),
  probe: (b) => ({ projectId: b.projectId }),
  handler: async ({ tx, ctx, input }) => {
    const p = await getProjectRow(tx, input.projectId);
    const rows = await tx
      .select()
      .from(inventoryShares)
      .where(eq(inventoryShares.projectId, p.id))
      .orderBy(desc(inventoryShares.createdAt));
    const now = new Date();
    const links = [];
    for (const r of rows) {
      const live = !r.revokedAt && r.expiresAt > now;
      links.push({
        id: r.id,
        partnerName: r.partnerName,
        showPrices: r.showPrices,
        allowHolds: r.allowHolds,
        expiresAt: r.expiresAt,
        revokedAt: r.revokedAt,
        viewCount: r.viewCount,
        lastViewedAt: r.lastViewedAt,
        createdAt: r.createdAt,
        live,
        // Only working links can be copied again.
        url: live ? await shareUrlFor(tx, ctx.tenantId, r.tokenEnc, env().APP_URL) : null,
      });
    }
    const ids = rows.map((r) => r.id);
    const requests = ids.length
      ? await tx
          .select({
            id: partnerHoldRequests.id,
            shareId: partnerHoldRequests.shareId,
            unitId: partnerHoldRequests.unitId,
            unitNumber: units.unitNumber,
            requesterName: partnerHoldRequests.requesterName,
            requesterFirm: partnerHoldRequests.requesterFirm,
            hours: partnerHoldRequests.hours,
            note: partnerHoldRequests.note,
            status: partnerHoldRequests.status,
            declineReason: partnerHoldRequests.declineReason,
            holdUntil: partnerHoldRequests.holdUntil,
            decidedAt: partnerHoldRequests.decidedAt,
            createdAt: partnerHoldRequests.createdAt,
          })
          .from(partnerHoldRequests)
          .innerJoin(units, eq(units.id, partnerHoldRequests.unitId))
          .where(
            and(
              inArray(partnerHoldRequests.shareId, ids),
              or(
                eq(partnerHoldRequests.status, "pending"),
                gt(partnerHoldRequests.createdAt, new Date(now.getTime() - 30 * 86_400_000)),
              ),
            ),
          )
          .orderBy(
            sql`case when ${partnerHoldRequests.status} = 'pending' then 0 else 1 end`,
            desc(partnerHoldRequests.createdAt),
          )
          .limit(100)
      : [];
    return { links, requests };
  },
});
export type ProjectSharing = Awaited<ReturnType<typeof projectSharing.run>>;

/** The partner links this firm has added. */
export const partnerLinkList = defineQuery({
  name: "partnerLinks.list",
  auth: "tenant",
  // Flats another firm shared with this firm: in-house sales staff, not outside channel partners.
  permission: "inventory.hold",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx }) =>
    tx
      .select({
        id: partnerLinks.id,
        label: partnerLinks.label,
        createdAt: partnerLinks.createdAt,
        addedByName: users.name,
      })
      .from(partnerLinks)
      .leftJoin(users, eq(users.id, partnerLinks.addedBy))
      .orderBy(asc(partnerLinks.label)),
});
export type PartnerLinkRow = Awaited<ReturnType<typeof partnerLinkList.run>>[number];

/** One partner link opened: the live flats (read with the sharing firm's rights) and requests. */
export const partnerLinkOpen = defineQuery({
  name: "partnerLinks.open",
  auth: "tenant",
  permission: "inventory.hold",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.partnerLinkId }),
  handler: ({ tx, ctx, input }) => openPartnerLink(tx, ctx, input.id),
});
export type PartnerLinkView = Awaited<ReturnType<typeof partnerLinkOpen.run>>;

/** The public live page for a link. */
export const livePage = defineQuery({
  name: "live.open",
  auth: "public",
  input: z.object({ token: z.string().min(40).max(120) }),
  probe: null,
  probeExemptReason:
    "Public live availability page. The firm comes only from the server-verified token (blind-index lookup inside that firm under RLS); returns flats of the one shared project, no holder names. Covered by test/db/sharing.test.ts.",
  rateLimit: { limit: 60, windowSeconds: 60, by: "ip" },
  handler: ({ input, meta }) => openLivePage(input.token, meta),
});
export type LivePage = Awaited<ReturnType<typeof livePage.run>>;
