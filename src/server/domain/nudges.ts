import "server-only";
import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { withTenant, type Tx } from "@/server/db/client";
import { bookings, leads, notifications, siteVisits, units } from "@/server/db/schema";
import type { NotificationKind } from "@/lib/lead-options";
import { OPEN_VISIT_STATUSES } from "@/lib/followup-options";
import { uuidv7 } from "@/lib/uuid";

/** Things left hanging for this long get a daily reminder. */
export const STALE_DAYS = 3;
const DAY = 86_400_000;

async function seenToday(tx: Tx, kind: NotificationKind, key: string, id: string, now: Date) {
  const [n] = await tx
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.kind, kind),
        sql`${notifications.data}->>${key} = ${id}`,
        gte(notifications.createdAt, new Date(now.getTime() - 20 * 3_600_000)),
      ),
    )
    .limit(1);
  return Boolean(n);
}

/**
 * Daily nudges for work left hanging for 3 days or more: tentative bookings not yet confirmed or
 * cancelled (to the booking owner), and site visits whose time has passed without an outcome (to
 * the visiting agent). Each item nudges at most once in 20 hours, so a frequent sweep is safe.
 */
export async function staleNudges(tenantId: string, now = new Date()) {
  return withTenant({ tenantId }, async (tx) => {
    const cutoff = new Date(now.getTime() - STALE_DAYS * DAY);
    const tentative = await tx
      .select({
        id: bookings.id,
        leadId: bookings.leadId,
        ownerId: bookings.ownerId,
        unit: units.unitNumber,
      })
      .from(bookings)
      .leftJoin(units, eq(units.id, bookings.unitId))
      .where(and(eq(bookings.stage, "tentative"), lte(bookings.createdAt, cutoff)));
    let bookingsNudged = 0;
    for (const b of tentative) {
      if (!b.ownerId || (await seenToday(tx, "booking_tentative", "bookingId", b.id, now)))
        continue;
      await tx.insert(notifications).values({
        id: uuidv7(),
        tenantId,
        userId: b.ownerId,
        kind: "booking_tentative",
        leadId: b.leadId,
        data: { bookingId: b.id, detail: b.unit ?? null },
      });
      bookingsNudged++;
    }
    const visits = await tx
      .select({ id: siteVisits.id, leadId: siteVisits.leadId, agentId: siteVisits.agentId })
      .from(siteVisits)
      .innerJoin(leads, eq(leads.id, siteVisits.leadId))
      .where(
        and(
          inArray(siteVisits.status, [...OPEN_VISIT_STATUSES]),
          lte(siteVisits.scheduledAt, cutoff),
          isNull(leads.deletedAt),
        ),
      );
    let visitsNudged = 0;
    for (const v of visits) {
      if (await seenToday(tx, "visit_feedback", "visitId", v.id, now)) continue;
      await tx.insert(notifications).values({
        id: uuidv7(),
        tenantId,
        userId: v.agentId,
        kind: "visit_feedback",
        leadId: v.leadId,
        data: { visitId: v.id },
      });
      visitsNudged++;
    }
    return { bookings: bookingsNudged, visits: visitsNudged };
  });
}
