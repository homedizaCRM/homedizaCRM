"use server";
import { and, desc, eq, ilike, or } from "drizzle-orm";
import { z } from "zod";
import { blindIndex } from "@/server/crypto";
import { contacts, leads, pipelineStages, projects } from "@/server/db/schema";
import { leadVisible } from "@/server/domain/leads";
import { normalizePhone } from "@/lib/phone";
import { defineAction } from "@/server/ops/define";
import { can } from "@/server/policy";

/**
 * Ctrl+K search: leads (by name, or by phone through the blind index) within the user's lead scope,
 * and projects. Units (M5) join here, each through the policy scope for its entity.
 */
export const commandSearch = defineAction({
  name: "search.command",
  readOnly: true,
  auth: "tenant",
  permission: "app.access",
  input: z.object({ q: z.string().trim().min(1).max(80) }),
  probe: () => ({ q: "Probe" }),
  handler: async ({ tx, ctx, input }) => {
    const results: {
      type: "project" | "lead";
      id: string;
      title: string;
      subtitle: string;
      href: string;
    }[] = [];
    const like = `%${input.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    if (can(ctx, "lead.read")) {
      const phone = /\d{6,}/.test(input.q.replace(/\D/g, "")) ? normalizePhone(input.q) : null;
      const h = phone ? blindIndex(ctx.tenantId, "phone", phone) : null;
      const rows = await tx
        .select({ id: leads.id, name: contacts.name, stage: pipelineStages.name })
        .from(leads)
        .innerJoin(contacts, eq(contacts.id, leads.contactId))
        .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
        .where(
          and(
            leadVisible(ctx),
            h
              ? or(eq(contacts.phoneHash, h), eq(contacts.altPhoneHash, h))
              : ilike(contacts.name, like),
          ),
        )
        .orderBy(desc(leads.lastActivityAt))
        .limit(6);
      for (const r of rows)
        results.push({
          type: "lead",
          id: r.id,
          title: r.name,
          subtitle: r.stage,
          href: `/leads/${r.id}`,
        });
    }
    if (can(ctx, "inventory.read")) {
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
