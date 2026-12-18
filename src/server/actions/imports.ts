"use server";
import { z } from "zod";
import { record } from "@/server/audit";
import {
  createImport,
  getImport,
  mappingInput,
  parseSpreadsheet,
  previewImport,
  queueImport,
} from "@/server/domain/imports";
import { assertActiveMember, stageOf } from "@/server/domain/leads";
import { scheduleImport } from "@/server/jobs/lead-import";
import { defineAction } from "@/server/ops/define";
import { ValidationError } from "@/server/ops/errors";
import { can } from "@/server/policy";
import {
  CONSENT_PURPOSES,
  CONSENT_SOURCES,
  LEAD_SOURCES,
  MAX_IMPORT_BYTES,
} from "@/lib/lead-options";

export const uploadImport = defineAction({
  name: "imports.upload",
  auth: "tenant",
  permission: "lead.import",
  input: z.object({ file: z.instanceof(File) }),
  probe: () => ({
    file: new File([new TextEncoder().encode("Name,Phone\nProbe Buyer,9000000002\n")], "p.csv", {
      type: "text/csv",
    }),
  }),
  rateLimit: { limit: 20, windowSeconds: 3600 },
  handler: async ({ tx, ctx, input, actor }) => {
    const f = input.file;
    if (f.size === 0 || f.size > MAX_IMPORT_BYTES)
      throw new ValidationError("Files can be up to 2 MB.", { file: ["Files can be up to 2 MB."] });
    const sheet = await parseSpreadsheet(new Uint8Array(await f.arrayBuffer()));
    return createImport(tx, ctx, actor, f.name || "import.csv", sheet);
  },
});

export const previewImportAction = defineAction({
  name: "imports.preview",
  auth: "tenant",
  permission: "lead.import",
  input: z.object({
    importId: z.uuid(),
    mapping: mappingInput,
    defaults: z.object({
      ownerId: z.uuid().nullable(),
      stageId: z.uuid(),
      source: z.enum(LEAD_SOURCES),
      consentSource: z.enum(CONSENT_SOURCES),
      consentPurposes: z.array(z.enum(CONSENT_PURPOSES)).min(1).max(3),
      duplicateMode: z.enum(["skip", "add_lead"]),
    }),
  }),
  probe: (b) => [
    {
      importId: b.importId,
      mapping: { name: 0, phone: 1 },
      defaults: {
        ownerId: null,
        stageId: b.stageId,
        source: "other",
        consentSource: "import",
        consentPurposes: ["servicing"],
        duplicateMode: "skip",
      },
    },
  ],
  handler: async ({ tx, ctx, input }) => {
    await getImport(tx, input.importId);
    await stageOf(tx, input.defaults.stageId);
    let ownerId = input.defaults.ownerId;
    if (ownerId && ownerId !== ctx.userId) {
      if (!can(ctx, "lead.reassign")) ownerId = ctx.userId;
      else await assertActiveMember(tx, ownerId, "defaults.ownerId");
    }
    if (!ownerId && !can(ctx, "lead.reassign")) ownerId = ctx.userId;
    return previewImport(tx, ctx, input.importId, input.mapping, {
      ...input.defaults,
      ownerId,
    });
  },
});

export const commitImport = defineAction({
  name: "imports.commit",
  auth: "tenant",
  permission: "lead.import",
  input: z.object({
    importId: z.uuid(),
    confirmed: z.literal(true, { error: "Confirm these people agreed to be contacted." }),
  }),
  probe: (b) => ({ importId: b.importId, confirmed: true }),
  handler: async ({ tx, ctx, input, actor }) => {
    const imp = await queueImport(tx, input.importId);
    await record(tx, actor, {
      action: "lead.import_start",
      entityType: "lead_import",
      entityId: imp.id,
      after: { counts: imp.counts, duplicateMode: imp.defaults?.duplicateMode ?? null },
    });
    await scheduleImport(ctx.tenantId, imp.id);
    return { id: imp.id };
  },
});
