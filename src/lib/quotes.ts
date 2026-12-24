import { z } from "zod";
import { MAX_EXTRAS } from "./quote-options";

export * from "./quote-options";
export * from "./quote-math";

const paise = z.string().regex(/^\d{1,15}$/);

/** What a quote stores: every line as it was quoted (amounts as strings of paise). */
export const quoteBreakdown = z.object({
  source: z.enum(["sheet", "price"]),
  basis: z.enum(["carpet", "super"]).nullable(),
  areaSqft: z.number().nullable(),
  ratePaise: paise.nullable(),
  floorRisePaise: paise,
  basicPaise: paise,
  charges: z.array(z.object({ label: z.string().max(60), amountPaise: paise })).max(20),
  discountPaise: paise,
  agreementPaise: paise,
  gstBps: z.number().int().min(0).max(2800),
  gstPaise: paise,
  stampDutyBps: z.number().int().min(0).max(1500),
  stampDutyPaise: paise,
  registrationBps: z.number().int().min(0).max(500),
  registrationPaise: paise,
  extras: z.array(z.object({ label: z.string().max(60), amountPaise: paise })).max(MAX_EXTRAS),
  totalPaise: paise,
});
export type QuoteBreakdown = z.output<typeof quoteBreakdown>;
