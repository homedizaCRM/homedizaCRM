import "server-only";
import { z } from "zod";
import { marketingTemplates } from "@/server/domain/campaigns";
import { buyersFor, priceNewsCount, priceNewsList, projectNews } from "@/server/domain/price-news";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";
import { PRICE_ALERT_KINDS } from "@/lib/price-news";
import { whatsappMode } from "./followups";

/** Projects with price news in the last 30 days. */
export const priceNewsQuery = defineQuery({
  name: "priceNews.list",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => ({
    news: await priceNewsList(tx),
    can: { tell: can(ctx, "lead.update") && can(ctx, "lead.read") },
  }),
});
export type PriceNewsData = Awaited<ReturnType<typeof priceNewsQuery.run>>;

/** One project's news, and the buyers in the caller's scope who fit the picked kind. */
export const projectNewsQuery = defineQuery({
  name: "priceNews.project",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({ projectId: z.uuid(), kind: z.enum(PRICE_ALERT_KINDS).optional() }),
  probe: (b) => ({ projectId: b.projectId }),
  handler: async ({ tx, ctx, input }) => {
    const news = await projectNews(tx, input.projectId);
    const kind =
      input.kind && news.kinds.includes(input.kind) ? input.kind : (news.kinds[0] ?? "rise_coming");
    const tell = can(ctx, "lead.update") && can(ctx, "lead.read");
    return {
      ...news,
      kind,
      buyers: tell ? await buyersFor(tx, ctx, input.projectId, kind) : [],
      templates: tell ? await marketingTemplates(tx) : [],
      whatsappMode: await whatsappMode(tx),
      can: { tell },
    };
  },
});
export type ProjectNewsData = Awaited<ReturnType<typeof projectNewsQuery.run>>;

export const priceNewsCountQuery = defineQuery({
  name: "priceNews.count",
  auth: "tenant",
  permission: "inventory.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => ({ n: await priceNewsCount(tx, ctx) }),
});
