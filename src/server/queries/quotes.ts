import "server-only";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { messageTemplates } from "@/server/db/schema";
import {
  canQuote,
  getQuote,
  openQuote,
  quotableUnits,
  quotesForLead,
} from "@/server/domain/quotes";
import { env } from "@/server/env";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";

/** A lead's quotes, for the lead page. */
export const leadQuotesQuery = defineQuery({
  name: "quotes.forLead",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ leadId: z.uuid() }),
  probe: (b) => ({ leadId: b.leadId }),
  handler: async ({ tx, ctx, input }) => {
    const create = canQuote(ctx);
    return {
      rows: await quotesForLead(tx, ctx, input.leadId),
      units: create ? await quotableUnits(tx) : [],
      can: { create },
    };
  },
});
export type LeadQuotesData = Awaited<ReturnType<typeof leadQuotesQuery.run>>;

/** One quote with what staff can do with it. */
export const quoteDetailQuery = defineQuery({
  name: "quotes.detail",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({ quoteId: z.uuid() }),
  probe: (b) => ({ quoteId: b.quoteId }),
  handler: async ({ tx, ctx, input }) => {
    const d = await getQuote(tx, ctx, input.quoteId, env().APP_URL);
    const manage = can(ctx, "lead.update");
    const templates = manage
      ? await tx
          .select({
            id: messageTemplates.id,
            label: messageTemplates.label,
            variables: messageTemplates.variables,
          })
          .from(messageTemplates)
          .where(and(eq(messageTemplates.active, true)))
      : [];
    return {
      ...d,
      // Templates that carry the quote link come first; others would send without it.
      templates: templates
        .map((x) => ({
          id: x.id,
          label: x.label,
          hasLink: x.variables.some((v) => v.field === "quote.link"),
        }))
        .sort((a, b) => Number(b.hasLink) - Number(a.hasLink)),
      can: { manage, book: can(ctx, "booking.manage") },
    };
  },
});
export type QuoteDetailData = Awaited<ReturnType<typeof quoteDetailQuery.run>>;

/** The buyer's quote page (public): the firm comes only from the link. */
export const publicQuoteQuery = defineQuery({
  name: "quotes.public",
  auth: "public",
  input: z.object({ token: z.string().min(40).max(120) }),
  rateLimit: { limit: 60, windowSeconds: 600, by: "ip" },
  probe: null,
  probeExemptReason:
    "Public quote page. The firm comes only from the server-verified link token; covered by test/db/quotes.test.ts.",
  handler: ({ input }) => openQuote(input.token),
});
export type PublicQuoteData = Awaited<ReturnType<typeof publicQuoteQuery.run>>;
