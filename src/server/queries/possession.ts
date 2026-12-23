import "server-only";
import { z } from "zod";
import { possessionKpis, possessionList, possessionView } from "@/server/domain/possession";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";

/** M42: a booking's possession panel. Not found outside the reader's booking scope. */
export const possessionQuery = defineQuery({
  name: "possession.get",
  auth: "tenant",
  permission: "booking.read",
  input: z.object({ bookingId: z.uuid() }),
  probe: (b) => ({ bookingId: b.bookingId }),
  handler: async ({ tx, ctx, input }) => ({
    ...(await possessionView(tx, ctx, input.bookingId)),
    can: { manage: can(ctx, "booking.manage") },
  }),
});
export type PossessionData = Awaited<ReturnType<typeof possessionQuery.run>>;

/** M42: bookings whose possession is near or past, or with open snags. */
export const possessionListQuery = defineQuery({
  name: "possession.list",
  auth: "tenant",
  permission: "booking.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const now = new Date();
    const rows = await possessionList(tx, ctx, now);
    return { rows, kpis: await possessionKpis(tx, ctx, rows, now) };
  },
});
export type PossessionListData = Awaited<ReturnType<typeof possessionListQuery.run>>;
