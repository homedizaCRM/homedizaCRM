import "server-only";
import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { record } from "@/server/audit";
import { blindIndex, decryptField, encryptField } from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import { contacts, leads, projects, siteVisits, tasks, tenants, users } from "@/server/db/schema";
import { ValidationError } from "@/server/ops/errors";
import { uuidv7 } from "@/lib/uuid";
import { freeText } from "@/lib/validation";
import {
  BUYER_COMMENT_MAX,
  NEXT_STEP_TASK_DAYS,
  RATING_LINK_DAYS,
  type VisitNextStep,
} from "@/lib/visit-day";
import { hasContactDetails } from "@/lib/portal-listings";
import { shareTokenTenant } from "./matching";
import { notify } from "./notifications";

/**
 * M31: the buyer's rating link for a finished visit, and the follow-up task its next step makes.
 * Kept apart from followups.ts so that module can call it without an import cycle.
 */
export const RATING_TOKEN = { table: "site_visits", column: "rating_token" } as const;
export const ratingHash = (tenantId: string, token: string) =>
  blindIndex(tenantId, "identifier", `visit-rating:${token}`);
export const ratingUrl = (appUrl: string, token: string) =>
  new URL(`/v/${token}`, appUrl).toString();

const DAY_MS = 86_400_000;

/** Give a finished visit its rating link (works RATING_LINK_DAYS days, once). */
export async function issueRatingLink(tx: Tx, tenantId: string, visitId: string, now = new Date()) {
  const token = `${tenantId}.${randomBytes(24).toString("base64url")}`;
  await tx
    .update(siteVisits)
    .set({
      ratingTokenHash: ratingHash(tenantId, token),
      ratingTokenEnc: await encryptField(tx, tenantId, RATING_TOKEN, token),
      ratingExpiresAt: new Date(now.getTime() + RATING_LINK_DAYS * DAY_MS),
    })
    .where(eq(siteVisits.id, visitId));
  return token;
}

/** The newest unanswered, unexpired rating link for a lead's visits, for the template variable. */
export async function ratingUrlForLead(
  tx: Tx,
  tenantId: string,
  leadId: string,
  appUrl: string,
  now = new Date(),
): Promise<string | null> {
  const [v] = await tx
    .select({ enc: siteVisits.ratingTokenEnc })
    .from(siteVisits)
    .where(
      and(
        eq(siteVisits.leadId, leadId),
        eq(siteVisits.status, "done"),
        isNotNull(siteVisits.ratingTokenEnc),
        isNull(siteVisits.buyerRatedAt),
        gt(siteVisits.ratingExpiresAt, now),
      ),
    )
    .orderBy(desc(siteVisits.completedAt))
    .limit(1);
  return v?.enc ? ratingUrl(appUrl, await decryptField(tx, tenantId, RATING_TOKEN, v.enc)) : null;
}

const STEP_TITLE: Record<Exclude<VisitNextStep, "not_interested">, string> = {
  book: "Send the cost sheet and booking steps",
  second_visit: "Plan a second visit",
  family_visit: "Plan a visit with the family",
  think: "Follow up after the site visit",
};

/** The follow-up a visit's next step calls for, for the agent who took the buyer around. */
export async function nextStepTask(
  tx: Tx,
  tenantId: string,
  visit: { leadId: string; agentId: string },
  step: VisitNextStep | null,
  createdBy: string,
  now = new Date(),
) {
  if (!step || step === "not_interested") return null;
  const id = uuidv7();
  await tx.insert(tasks).values({
    id,
    tenantId,
    leadId: visit.leadId,
    assigneeId: visit.agentId,
    createdBy,
    kind: step === "second_visit" || step === "family_visit" ? "meeting" : "follow_up",
    priority: step === "book" ? "high" : "normal",
    title: STEP_TITLE[step],
    dueAt: new Date(now.getTime() + NEXT_STEP_TASK_DAYS[step] * DAY_MS),
  });
  return id;
}

// ---- The buyer's side (public) -------------------------------------------------------------------

async function visitForToken(tx: Tx, tenantId: string, token: string) {
  const [r] = await tx
    .select({ visit: siteVisits, leadOwner: leads.ownerId, buyer: contacts.name })
    .from(siteVisits)
    .innerJoin(leads, eq(leads.id, siteVisits.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(
      and(
        eq(siteVisits.ratingTokenHash, ratingHash(tenantId, token)),
        eq(siteVisits.status, "done"),
      ),
    )
    .limit(1);
  return r ?? null;
}

export type RatingPage =
  | { state: "gone" }
  | {
      state: "open" | "done";
      firm: string;
      buyerFirstName: string;
      agentFirstName: string | null;
      projectName: string | null;
      visitAt: Date;
      rating: number | null;
    };

/** What the rating page shows. The firm comes only from the token, checked inside that firm. */
export async function openRating(token: string, now = new Date()): Promise<RatingPage> {
  const tenantId = shareTokenTenant(token);
  if (!tenantId) return { state: "gone" };
  return withTenant({ tenantId }, async (tx) => {
    const r = await visitForToken(tx, tenantId, token);
    if (!r) return { state: "gone" };
    const answered = r.visit.buyerRatedAt !== null;
    if (!answered && (!r.visit.ratingExpiresAt || r.visit.ratingExpiresAt <= now))
      return { state: "gone" };
    const [firm] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
    const [agent] = await tx
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, r.visit.agentId));
    const project = r.visit.projectId
      ? (
          await tx
            .select({ name: projects.name })
            .from(projects)
            .where(eq(projects.id, r.visit.projectId))
        )[0]
      : undefined;
    return {
      state: answered ? "done" : "open",
      firm: firm?.name ?? "",
      buyerFirstName: r.buyer.split(/\s+/)[0] ?? "",
      agentFirstName: agent?.name.split(/\s+/)[0] ?? null,
      projectName: project?.name ?? null,
      visitAt: r.visit.scheduledAt,
      rating: r.visit.buyerRating,
    };
  });
}

export const submitRatingInput = z.object({
  token: z.string().min(40).max(120),
  rating: z.coerce.number().int().min(1, "Pick 1 to 5 stars.").max(5),
  comment: freeText(BUYER_COMMENT_MAX)
    .refine((v) => !hasContactDetails(v), "Please leave out phone numbers and emails.")
    .optional(),
});

export async function submitRating(
  input: z.output<typeof submitRatingInput>,
  meta: { ip: string | null; userAgent: string | null; requestId: string | null },
  now = new Date(),
) {
  const tenantId = shareTokenTenant(input.token);
  const gone = () => new ValidationError("This link no longer works.");
  if (!tenantId) throw gone();
  return withTenant({ tenantId }, async (tx) => {
    const r = await visitForToken(tx, tenantId, input.token);
    if (!r || !r.visit.ratingExpiresAt || r.visit.ratingExpiresAt <= now) throw gone();
    if (r.visit.buyerRatedAt) throw new ValidationError("Thanks, we already have your rating.");
    const comment = input.comment?.length ? input.comment : null;
    await tx
      .update(siteVisits)
      .set({ buyerRating: input.rating, buyerComment: comment, buyerRatedAt: now })
      .where(eq(siteVisits.id, r.visit.id));
    await notify(tx, tenantId, [r.visit.agentId, r.leadOwner], "visit_rated", r.visit.leadId, {
      rating: input.rating,
      visitId: r.visit.id,
    });
    // The comment's text stays out of the audit log.
    await record(
      tx,
      { tenantId, userId: null, kind: "system", ...meta },
      {
        action: "visit.buyer_rating",
        entityType: "site_visit",
        entityId: r.visit.id,
        after: { rating: input.rating, commentChars: comment?.length ?? 0 },
      },
    );
    return { rating: input.rating };
  });
}
