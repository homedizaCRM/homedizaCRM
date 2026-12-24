/**
 * M42 possession and handover: shared rules for the screens, the domain and the reminder sweep.
 * Pure, so they are easy to test.
 */
import { z } from "zod";
import { freeText } from "./validation";

import { CHECKLIST_ITEMS, SNAG_ROOMS, type ChecklistItem } from "./possession-options";

export * from "./possession-options";

const isoDate = z.iso.date();

export const checklistInput = z
  .object(Object.fromEntries(CHECKLIST_ITEMS.map((k) => [k, isoDate.nullable().optional()])))
  .strict() as z.ZodType<Partial<Record<ChecklistItem, string | null>>>;

export const snagText = freeText(500).pipe(z.string().min(3, "Say what needs fixing."));
export const snagRoom = z.enum(SNAG_ROOMS);
