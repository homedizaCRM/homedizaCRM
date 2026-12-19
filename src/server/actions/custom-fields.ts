"use server";
import { z } from "zod";
import {
  customValuesInput,
  fieldDefInput,
  moveFieldDef,
  saveCustomValues,
  saveFieldDef,
  setFieldArchived,
} from "@/server/domain/custom-fields";
import { defineAction } from "@/server/ops/define";

export const saveFieldDefAction = defineAction({
  name: "customFields.save",
  auth: "tenant",
  permission: "settings.manage",
  input: fieldDefInput,
  probe: () => ({ entity: "lead", label: "Probe field", type: "text" }),
  handler: ({ tx, ctx, input, actor }) => saveFieldDef(tx, ctx, actor, input),
});

export const archiveFieldDefAction = defineAction({
  name: "customFields.archive",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ id: z.uuid(), archived: z.boolean() }),
  probe: (b) => ({ id: b.customFieldId, archived: true }),
  handler: ({ tx, input, actor }) => setFieldArchived(tx, actor, input),
});

export const moveFieldDefAction = defineAction({
  name: "customFields.move",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ id: z.uuid(), direction: z.enum(["up", "down"]) }),
  probe: (b) => ({ id: b.customFieldId, direction: "down" }),
  handler: ({ tx, input, actor }) => moveFieldDef(tx, actor, input),
});

/** The record's own permission (lead.update, inventory.manage, booking.manage) is checked inside. */
export const saveCustomValuesAction = defineAction({
  name: "customFields.saveValues",
  auth: "tenant",
  permission: "app.access",
  input: customValuesInput,
  probe: (b) => [
    { entity: "lead", id: b.leadId, values: { probe: "x" } },
    { entity: "contact", id: b.contactId, values: {} },
    { entity: "project", id: b.projectId, values: {} },
    { entity: "unit", id: b.unitId, values: {} },
    { entity: "booking", id: b.bookingId, values: {} },
  ],
  handler: ({ tx, ctx, input, actor }) => saveCustomValues(tx, ctx, actor, input),
});
