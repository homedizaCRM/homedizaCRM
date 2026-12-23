/**
 * M42 possession and handover: shared rules for the screens, the domain and the reminder sweep.
 * Pure, so they are easy to test.
 */
import { z } from "zod";
import { freeText } from "./validation";

/** Things given to the buyer at handover, in the order they usually happen. */
export const CHECKLIST_ITEMS = [
  "possession_letter",
  "occupancy_certificate",
  "keys",
  "meter_transfer",
  "society_membership",
  "maintenance_paid",
  "warranty_documents",
] as const;
export type ChecklistItem = (typeof CHECKLIST_ITEMS)[number];
/** Item → the date it was done (YYYY-MM-DD). */
export type Checklist = Partial<Record<ChecklistItem, string>>;

export const SNAG_STATUSES = ["open", "fixed", "accepted"] as const;
export type SnagStatus = (typeof SNAG_STATUSES)[number];
export const SNAG_SOURCES = ["staff", "buyer"] as const;
export type SnagSource = (typeof SNAG_SOURCES)[number];

/** Rooms a snag is usually in; "other" lets the person name it in the description. */
export const SNAG_ROOMS = [
  "living",
  "kitchen",
  "bedroom",
  "bathroom",
  "balcony",
  "doors_windows",
  "electrical",
  "plumbing",
  "common_area",
  "other",
] as const;
export type SnagRoom = (typeof SNAG_ROOMS)[number];

/** Where a booking is on the way to the keys. Worked out, never stored, so it cannot drift. */
export const POSSESSION_STATUSES = [
  "not_set",
  "upcoming",
  "snagging",
  "ready",
  "handed_over",
] as const;
export type PossessionStatus = (typeof POSSESSION_STATUSES)[number];

/** Reminders go this many days before the possession date. */
export const REMINDER_DAYS = [30, 7] as const;
export type ReminderDay = (typeof REMINDER_DAYS)[number];

export function possessionStatus(p: {
  possessionOn: string | null;
  offerOn: string | null;
  handedOverOn: string | null;
  openSnags: number;
}): PossessionStatus {
  if (p.handedOverOn) return "handed_over";
  if (p.openSnags > 0) return "snagging";
  if (p.offerOn) return "ready";
  if (p.possessionOn) return "upcoming";
  return "not_set";
}

/** Whole days from `today` to `date` (both YYYY-MM-DD); negative when the date has passed. */
export function daysUntil(date: string, today: string): number {
  return Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  );
}

/**
 * The reminder due today for a possession date, if any: the 30-day one from 30 down to 8 days
 * before, the 7-day one from 7 days down to the day itself, each only once. A sweep that missed
 * a day still sends; a date moved later does not send the same reminder twice.
 */
export function reminderDue(
  possessionOn: string | null,
  today: string,
  sent: { r30: string | null; r7: string | null },
): ReminderDay | null {
  if (!possessionOn) return null;
  const d = daysUntil(possessionOn, today);
  if (d < 0) return null;
  if (d <= 7) return sent.r7 ? null : 7;
  if (d <= 30) return sent.r30 ? null : 30;
  return null;
}

/** Checklist progress, counted over the fixed list (unknown keys are ignored). */
export function checklistProgress(c: Checklist) {
  const done = CHECKLIST_ITEMS.filter((k) => !!c[k]).length;
  return { done, total: CHECKLIST_ITEMS.length };
}

const isoDate = z.iso.date();

export const checklistInput = z
  .object(Object.fromEntries(CHECKLIST_ITEMS.map((k) => [k, isoDate.nullable().optional()])))
  .strict() as z.ZodType<Partial<Record<ChecklistItem, string | null>>>;

export const snagText = freeText(500).pipe(z.string().min(3, "Say what needs fixing."));
export const snagRoom = z.enum(SNAG_ROOMS);
