"use server";
import { z } from "zod";
import {
  customFileInput,
  customValuesInput,
  fieldDefInput,
  moveFieldDef,
  removeCustomFile,
  saveCustomValues,
  saveFieldDef,
  setFieldArchived,
  uploadCustomFile,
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

/** Upload the file for a "file" custom field. Scope and the record's edit permission inside. */
export const uploadCustomFileAction = defineAction({
  name: "customFields.uploadFile",
  auth: "tenant",
  permission: "app.access",
  input: customFileInput.extend({ file: z.instanceof(File) }),
  probe: (b) => ({
    entity: "lead",
    id: b.leadId,
    key: "probe_file",
    file: new File([new TextEncoder().encode("%PDF-1.4 probe")], "probe.pdf", {
      type: "application/pdf",
    }),
  }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => uploadCustomFile(tx, ctx, actor, input),
});

export const removeCustomFileAction = defineAction({
  name: "customFields.removeFile",
  auth: "tenant",
  permission: "app.access",
  input: customFileInput,
  probe: (b) => ({ entity: "lead", id: b.leadId, key: "probe_file" }),
  handler: ({ tx, ctx, input, actor }) => removeCustomFile(tx, ctx, actor, input),
});
