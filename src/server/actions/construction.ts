"use server";
import { z } from "zod";
import {
  addPhoto,
  completeStage,
  completeStageInput,
  deleteStage,
  deleteUpdate,
  demandSettingsInput,
  moveStage,
  removePhoto,
  reopenStage,
  saveDemandSettings,
  saveStage,
  saveUpdate,
  stageInput,
  updateInput,
} from "@/server/domain/construction";
import { defineAction } from "@/server/ops/define";

export const saveStageAction = defineAction({
  name: "construction.stage.save",
  auth: "tenant",
  permission: "inventory.manage",
  input: stageInput,
  probe: (b) => [
    { projectId: b.projectId, name: "Slab 9" },
    { id: b.constructionStageId, projectId: b.projectId, name: "Slab 9" },
  ],
  handler: ({ tx, ctx, input, actor }) => saveStage(tx, ctx, actor, input),
});

export const moveStageAction = defineAction({
  name: "construction.stage.move",
  auth: "tenant",
  permission: "inventory.manage",
  input: z.object({ stageId: z.uuid(), direction: z.enum(["up", "down"]) }),
  probe: (b) => ({ stageId: b.constructionStageId, direction: "up" }),
  handler: ({ tx, input, actor }) => moveStage(tx, actor, input),
});

export const deleteStageAction = defineAction({
  name: "construction.stage.delete",
  auth: "tenant",
  permission: "inventory.manage",
  input: z.object({ stageId: z.uuid() }),
  probe: (b) => ({ stageId: b.constructionStageId }),
  handler: ({ tx, input, actor }) => deleteStage(tx, actor, input.stageId),
});

export const completeStageAction = defineAction({
  name: "construction.stage.complete",
  auth: "tenant",
  permission: "inventory.manage",
  input: completeStageInput,
  probe: (b) => ({ stageId: b.constructionStageId, completedOn: "2026-12-01" }),
  handler: ({ tx, ctx, input, actor }) => completeStage(tx, ctx, actor, input, new Date()),
});

export const reopenStageAction = defineAction({
  name: "construction.stage.reopen",
  auth: "tenant",
  permission: "inventory.manage",
  input: z.object({ stageId: z.uuid() }),
  probe: (b) => ({ stageId: b.constructionStageId }),
  handler: ({ tx, input, actor }) => reopenStage(tx, actor, input.stageId),
});

export const saveUpdateAction = defineAction({
  name: "construction.update.save",
  auth: "tenant",
  permission: "inventory.manage",
  input: updateInput,
  probe: (b) => [
    { projectId: b.projectId, title: "Slab 9 cast", postedOn: "2026-12-01" },
    { id: b.constructionUpdateId, projectId: b.projectId, title: "x", postedOn: "2026-12-01" },
  ],
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => saveUpdate(tx, ctx, actor, input, new Date()),
});

export const deleteUpdateAction = defineAction({
  name: "construction.update.delete",
  auth: "tenant",
  permission: "inventory.manage",
  input: z.object({ updateId: z.uuid() }),
  probe: (b) => ({ updateId: b.constructionUpdateId }),
  handler: ({ tx, ctx, input, actor }) => deleteUpdate(tx, ctx, actor, input.updateId),
});

export const addPhotoAction = defineAction({
  name: "construction.photo.add",
  auth: "tenant",
  permission: "inventory.manage",
  input: z.object({ updateId: z.uuid(), file: z.instanceof(File) }),
  probe: (b) => ({
    updateId: b.constructionUpdateId,
    file: new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])], "site.jpg", {
      type: "image/jpeg",
    }),
  }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => addPhoto(tx, ctx, actor, input),
});

export const removePhotoAction = defineAction({
  name: "construction.photo.remove",
  auth: "tenant",
  permission: "inventory.manage",
  input: z.object({ attachmentId: z.uuid() }),
  probe: (b) => ({ attachmentId: b.constructionPhotoId }),
  handler: ({ tx, ctx, input, actor }) => removePhoto(tx, ctx, actor, input.attachmentId),
});

export const demandSettingsAction = defineAction({
  name: "construction.settings",
  auth: "tenant",
  permission: "settings.manage",
  input: demandSettingsInput,
  probe: null,
  probeExemptReason: "Writes only the caller's own firm settings row (tenant from the session).",
  handler: ({ tx, ctx, input, actor }) => saveDemandSettings(tx, ctx, actor, input),
});
