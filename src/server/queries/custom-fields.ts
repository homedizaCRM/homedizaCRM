import "server-only";
import { asc } from "drizzle-orm";
import { z } from "zod";
import { customFieldDefs } from "@/server/db/schema";
import { customForRecord } from "@/server/domain/custom-fields";
import { defineQuery } from "@/server/ops/define";
import { can } from "@/server/policy";
import { CUSTOM_ENTITIES, type CustomEntity } from "@/lib/custom-fields";

export const customFieldList = defineQuery({
  name: "customFields.list",
  auth: "tenant",
  permission: "settings.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const rows = await tx
      .select({
        id: customFieldDefs.id,
        entity: customFieldDefs.entity,
        key: customFieldDefs.key,
        label: customFieldDefs.label,
        type: customFieldDefs.type,
        options: customFieldDefs.options,
        required: customFieldDefs.required,
        archivedAt: customFieldDefs.archivedAt,
      })
      .from(customFieldDefs)
      .orderBy(
        asc(customFieldDefs.entity),
        asc(customFieldDefs.position),
        asc(customFieldDefs.createdAt),
      );
    return { rows, canManage: can(ctx, "settings.manage") };
  },
});
export type CustomFieldListData = Awaited<ReturnType<typeof customFieldList.run>>;

/** Definitions and stored values for one record, after the record's own scope check. */
export const customForRecordQuery = defineQuery({
  name: "customFields.forRecord",
  auth: "tenant",
  permission: "app.access",
  input: z.object({ entity: z.enum(CUSTOM_ENTITIES), id: z.uuid() }),
  probe: (b) => [
    { entity: "lead", id: b.leadId },
    { entity: "contact", id: b.contactId },
    { entity: "project", id: b.projectId },
    { entity: "unit", id: b.unitId },
    { entity: "booking", id: b.bookingId },
  ],
  handler: ({ tx, ctx, input }) => customForRecord(tx, ctx, input.entity, input.id),
});
export type CustomRecordData = Awaited<ReturnType<typeof customForRecordQuery.run>>;

/**
 * For pages: the panel data for a record, or null when the user can't see custom fields there or
 * the record is gone (anonymised contact). Never throws for a missing panel.
 */
export async function customPanel(entity: CustomEntity, id: string) {
  try {
    const r = await customForRecordQuery.run({ entity, id });
    return r.defs.length ? r : null;
  } catch (e) {
    if (["not_found", "forbidden"].includes((e as { code?: string }).code ?? "")) return null;
    throw e;
  }
}
