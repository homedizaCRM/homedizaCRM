import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import type { Tx } from "@/server/db/client";
import { projects, siteVisits } from "@/server/db/schema";
import { ValidationError } from "@/server/ops/errors";
import type { PolicySubject } from "@/server/policy";
import { OPEN_VISIT_STATUSES } from "@/lib/followup-options";
import { ONSITE_METERS, distanceMeters } from "@/lib/visit-day";
import { getVisibleVisit } from "./followups";

type Subject = PolicySubject & { tenantId: string; userId: string };

const HOUR_MS = 3_600_000;
/** "On my way" and check-in work from 12 hours before the visit until 12 hours after it. */
const WINDOW_MS = 12 * HOUR_MS;

async function openToday(tx: Tx, ctx: Subject, visitId: string, now: Date) {
  const r = await getVisibleVisit(tx, ctx, visitId);
  // Only the agent taking the buyer around marks the trip and checks in.
  if (r.visit.agentId !== ctx.userId)
    throw new ValidationError("Only the agent on this visit can check in.");
  if (!OPEN_VISIT_STATUSES.includes(r.visit.status))
    throw new ValidationError("This visit is already closed.");
  if (Math.abs(r.visit.scheduledAt.getTime() - now.getTime()) > WINDOW_MS)
    throw new ValidationError("You can start a visit only on its day.");
  return r;
}

export async function startVisit(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  visitId: string,
  now = new Date(),
) {
  const { visit } = await openToday(tx, ctx, visitId, now);
  if (visit.stage) return { stage: visit.stage };
  await tx
    .update(siteVisits)
    .set({ stage: "on_the_way", startedAt: now })
    .where(eq(siteVisits.id, visit.id));
  await record(tx, actor, {
    action: "visit.start",
    entityType: "site_visit",
    entityId: visit.id,
    before: { stage: null },
    after: { stage: "on_the_way" },
  });
  return { stage: "on_the_way" as const };
}

/** The phone's position, used once to measure the distance to the project and then dropped. */
export const checkInInput = z.object({
  visitId: z.uuid(),
  position: z
    .object({
      lat: z.number().min(6).max(38),
      lng: z.number().min(68).max(98),
      accuracy: z.number().min(0).max(100_000),
    })
    .nullable(),
});

export async function checkIn(
  tx: Tx,
  ctx: Subject,
  actor: AuditActor,
  input: z.output<typeof checkInInput>,
  now = new Date(),
) {
  const { visit } = await openToday(tx, ctx, input.visitId, now);
  if (visit.stage === "at_site") throw new ValidationError("You have already checked in.");
  const pin = visit.projectId
    ? (
        await tx
          .select({ lat: projects.lat, lng: projects.lng })
          .from(projects)
          .where(eq(projects.id, visit.projectId))
      )[0]
    : undefined;
  const p = input.position;
  const distance =
    p && pin?.lat != null && pin.lng != null
      ? distanceMeters(p, { lat: pin.lat, lng: pin.lng })
      : null;
  const accuracy = p ? Math.round(p.accuracy) : null;
  await tx
    .update(siteVisits)
    .set({
      stage: "at_site",
      startedAt: visit.startedAt ?? now,
      arrivedAt: now,
      checkinDistanceM: distance,
      checkinAccuracyM: accuracy,
      checkinNoLocation: !p,
    })
    .where(eq(siteVisits.id, visit.id));
  const near = distance === null ? null : distance <= ONSITE_METERS + (accuracy ?? 0);
  // Only the distance goes on record, never the position.
  await record(tx, actor, {
    action: "visit.checkin",
    entityType: "site_visit",
    entityId: visit.id,
    before: { stage: visit.stage },
    after: { stage: "at_site", distanceM: distance, accuracyM: accuracy, near, noLocation: !p },
  });
  return { distanceM: distance, near, noLocation: !p };
}
