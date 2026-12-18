"use server";
import { ilike, or } from "drizzle-orm";
import { z } from "zod";
import { projects } from "@/server/db/schema";
import { defineAction } from "@/server/ops/define";
import { can } from "@/server/policy";

/**
 * Ctrl+K search. M1 searches projects; leads (M2) and units (M5) join here, each through the
 * policy scope for its entity.
 */
export const commandSearch = defineAction({
  name: "search.command",
  auth: "tenant",
  permission: "app.access",
  input: z.object({ q: z.string().trim().min(1).max(80) }),
  probe: () => ({ q: "Probe" }),
  handler: async ({ tx, ctx, input }) => {
    const results: {
      type: "project";
      id: string;
      title: string;
      subtitle: string;
      href: string;
    }[] = [];
    if (can(ctx, "inventory.read")) {
      const like = `%${input.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      const rows = await tx
        .select({
          id: projects.id,
          name: projects.name,
          locality: projects.locality,
          city: projects.city,
        })
        .from(projects)
        .where(or(ilike(projects.name, like), ilike(projects.locality, like)))
        .limit(8);
      for (const r of rows)
        results.push({
          type: "project",
          id: r.id,
          title: r.name,
          subtitle: `${r.locality}, ${r.city}`,
          href: `/inventory/projects/${r.id}`,
        });
    }
    return results;
  },
});
