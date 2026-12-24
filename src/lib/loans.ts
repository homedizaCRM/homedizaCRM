import { z } from "zod";

export * from "./loan-options";

export const loanChecklistItem = z.object({
  key: z.string().regex(/^(?:[a-z_]{2,30}|c_[0-9a-z]{6,12})$/),
  /** Only custom items carry a label; standard ones are translated from the key. */
  label: z.string().trim().max(60).nullable().default(null),
  done: z.boolean().default(false),
  doneOn: z.iso.date().nullable().default(null),
});
export type LoanChecklistItem = z.output<typeof loanChecklistItem>;
export const loanChecklist = z.array(loanChecklistItem).max(30);
