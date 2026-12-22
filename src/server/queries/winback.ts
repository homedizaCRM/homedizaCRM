import "server-only";
import { z } from "zod";
import { winbackCount, winbackList, winbackSettings } from "@/server/domain/winback";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";
import { templateOptions, whatsappMode } from "./followups";

/** Lost leads worth another try, in the caller's scope. */
export const winbackQuery = defineQuery({
  name: "winback.list",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const canAct = can(ctx, "lead.update");
    return {
      ...(await winbackList(tx, ctx)),
      can: { act: canAct, settings: can(ctx, "settings.manage") },
      templates: canAct ? await templateOptions(tx) : [],
      whatsappMode: await whatsappMode(tx),
    };
  },
});
export type WinbackData = Awaited<ReturnType<typeof winbackQuery.run>>;

export const winbackCountQuery = defineQuery({
  name: "winback.count",
  auth: "tenant",
  permission: "lead.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => ({ n: await winbackCount(tx, ctx) }),
});

export const winbackSettingsQuery = defineQuery({
  name: "winback.settingsRead",
  auth: "tenant",
  permission: "settings.read",
  input: z.object({}),
  probe: () => ({}),
  handler: ({ tx }) => winbackSettings(tx),
});
