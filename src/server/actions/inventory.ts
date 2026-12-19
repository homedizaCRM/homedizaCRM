"use server";
import { z } from "zod";
import {
  activatePriceSheet,
  applyPriceSheet,
  deleteTower,
  deleteUnit,
  developerInput,
  holdInput,
  holdUnit,
  importUnits,
  mediaInput,
  priceSheetInput,
  projectInput,
  releaseUnit,
  removeMedia,
  saveDeveloper,
  savePriceSheet,
  saveProject,
  saveTower,
  saveUnit,
  setProjectArchived,
  setUnitStatus,
  statusInput,
  towerInput,
  unitInput,
  uploadMedia,
} from "@/server/domain/inventory";
import { defineAction } from "@/server/ops/define";
import { ValidationError } from "@/server/ops/errors";

const probeProject = {
  name: "Probe",
  locality: "Probe",
  city: "Ahmedabad",
  status: "pre_launch",
  propertyType: "apartment",
} as const;
const probeSheet = {
  name: "Probe",
  effectiveFrom: "2030-01-01",
  basis: "carpet",
  baseRate: "5000",
  gst: "5",
  stampDuty: "4.9",
} as const;
const pdf = () =>
  new File([new TextEncoder().encode("%PDF-1.4 probe")], "probe.pdf", { type: "application/pdf" });
const csv = () =>
  new File([new TextEncoder().encode("Tower,Unit,Floor\nZ,Z-1,1\n")], "units.csv", {
    type: "text/csv",
  });

// ---- Developers and projects -----------------------------------------------------------------------

export const saveDeveloperAction = defineAction({
  name: "developers.save",
  auth: "tenant",
  permission: "inventory.manage",
  input: developerInput.extend({ developerId: z.uuid().nullable().default(null) }),
  probe: (b) => ({ developerId: b.developerId, name: "Probe" }),
  handler: ({ tx, ctx, input, actor }) => {
    const { developerId, ...fields } = input;
    return saveDeveloper(tx, ctx, actor, developerId, fields);
  },
});

export const saveProjectAction = defineAction({
  name: "projects.save",
  auth: "tenant",
  permission: "inventory.manage",
  input: projectInput.extend({ projectId: z.uuid().nullable().default(null) }),
  probe: (b) => [
    { projectId: b.projectId, ...probeProject },
    { projectId: null, ...probeProject, developerId: b.developerId },
  ],
  handler: ({ tx, ctx, input, actor }) => {
    const { projectId, ...fields } = input;
    return saveProject(tx, ctx, actor, projectId, fields);
  },
});

export const archiveProjectAction = defineAction({
  name: "projects.archive",
  auth: "tenant",
  permission: "inventory.manage",
  input: z.object({ projectId: z.uuid(), archived: z.boolean() }),
  probe: (b) => ({ projectId: b.projectId, archived: true }),
  handler: ({ tx, input, actor }) => setProjectArchived(tx, actor, input.projectId, input.archived),
});

// ---- Towers ------------------------------------------------------------------------------------------

export const saveTowerAction = defineAction({
  name: "towers.save",
  auth: "tenant",
  permission: "inventory.manage",
  input: towerInput.extend({ projectId: z.uuid(), towerId: z.uuid().nullable().default(null) }),
  probe: (b) => [
    { projectId: b.projectId, name: "Probe", totalFloors: 3 },
    { projectId: b.projectId, towerId: b.towerId, name: "Probe", totalFloors: 3 },
  ],
  handler: ({ tx, ctx, input, actor }) => {
    const { projectId, towerId, ...fields } = input;
    return saveTower(tx, ctx, actor, projectId, towerId, fields);
  },
});

export const deleteTowerAction = defineAction({
  name: "towers.delete",
  auth: "tenant",
  permission: "inventory.manage",
  input: z.object({ towerId: z.uuid() }),
  probe: (b) => ({ towerId: b.towerId }),
  handler: ({ tx, input, actor }) => deleteTower(tx, actor, input.towerId),
});

// ---- Units -------------------------------------------------------------------------------------------

export const saveUnitAction = defineAction({
  name: "units.save",
  auth: "tenant",
  permission: "inventory.manage",
  input: z.object({ unitId: z.uuid().nullable().default(null), unit: unitInput }),
  probe: (b) => [
    {
      unitId: b.unitId,
      unit: { listingKind: "resale", unitNumber: "P-1", propertyType: "apartment", locality: "X" },
    },
    {
      unit: {
        listingKind: "primary",
        projectId: b.projectId,
        towerId: b.towerId,
        unitNumber: "P-1",
        propertyType: "apartment",
      },
    },
  ],
  handler: ({ tx, ctx, input, actor }) => saveUnit(tx, ctx, actor, input.unitId, input.unit),
});

export const deleteUnitAction = defineAction({
  name: "units.delete",
  auth: "tenant",
  permission: "inventory.manage",
  input: z.object({ unitId: z.uuid() }),
  probe: (b) => ({ unitId: b.unitId }),
  handler: ({ tx, input, actor }) => deleteUnit(tx, actor, input.unitId),
});

export const holdUnitAction = defineAction({
  name: "units.hold",
  auth: "tenant",
  permission: "inventory.hold",
  input: holdInput,
  probe: (b) => ({ unitId: b.unitId, hours: 24 }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: async ({ tx, ctx, input, actor }) => {
    const r = await holdUnit(tx, ctx, actor, input);
    return { id: r.id };
  },
});

export const releaseUnitAction = defineAction({
  name: "units.release",
  auth: "tenant",
  permission: "inventory.hold",
  input: z.object({ unitId: z.uuid() }),
  probe: (b) => ({ unitId: b.unitId }),
  handler: ({ tx, ctx, input, actor }) => releaseUnit(tx, ctx, actor, input.unitId),
});

export const setUnitStatusAction = defineAction({
  name: "units.setStatus",
  auth: "tenant",
  permission: "inventory.manage",
  input: statusInput,
  probe: (b) => ({ unitId: b.unitId, status: "blocked" }),
  handler: ({ tx, input, actor }) => setUnitStatus(tx, actor, input),
});

export const importUnitsAction = defineAction({
  name: "units.import",
  auth: "tenant",
  permission: "inventory.manage",
  input: z.object({
    projectId: z.uuid(),
    file: z.instanceof(File),
    commit: z
      .union([z.boolean(), z.enum(["true", "false"])])
      .transform((v) => v === true || v === "true"),
  }),
  probe: (b) => ({ projectId: b.projectId, file: csv(), commit: true }),
  rateLimit: { limit: 30, windowSeconds: 600 },
  handler: async ({ tx, ctx, input, actor }) => {
    if (input.file.size === 0 || input.file.size > 2 * 1024 * 1024)
      throw new ValidationError("Files can be up to 2 MB.", { file: ["Files can be up to 2 MB."] });
    const bytes = new Uint8Array(await input.file.arrayBuffer());
    return importUnits(tx, ctx, actor, input.projectId, bytes, input.commit);
  },
});

// ---- Price sheets --------------------------------------------------------------------------------

export const savePriceSheetAction = defineAction({
  name: "priceSheets.save",
  auth: "tenant",
  permission: "inventory.manage",
  input: priceSheetInput.extend({
    projectId: z.uuid(),
    sheetId: z.uuid().nullable().default(null),
  }),
  probe: (b) => [
    { projectId: b.projectId, ...probeSheet },
    { projectId: b.projectId, sheetId: b.priceSheetId, ...probeSheet },
  ],
  handler: ({ tx, ctx, input, actor }) => {
    const { projectId, sheetId, ...fields } = input;
    return savePriceSheet(tx, ctx, actor, projectId, sheetId, fields);
  },
});

export const activatePriceSheetAction = defineAction({
  name: "priceSheets.activate",
  auth: "tenant",
  permission: "inventory.manage",
  input: z.object({ sheetId: z.uuid() }),
  probe: (b) => ({ sheetId: b.priceSheetId }),
  handler: ({ tx, input, actor }) => activatePriceSheet(tx, actor, input.sheetId),
});

export const applyPriceSheetAction = defineAction({
  name: "priceSheets.apply",
  auth: "tenant",
  permission: "inventory.manage",
  input: z.object({ projectId: z.uuid() }),
  probe: (b) => ({ projectId: b.projectId }),
  handler: ({ tx, input, actor }) => applyPriceSheet(tx, actor, input.projectId),
});

// ---- Media -------------------------------------------------------------------------------------------

export const uploadMediaAction = defineAction({
  name: "projectMedia.upload",
  auth: "tenant",
  permission: "inventory.manage",
  input: mediaInput,
  probe: (b) => ({ projectId: b.projectId, kind: "brochure", title: "Probe", file: pdf() }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => uploadMedia(tx, ctx, actor, input),
});

export const removeMediaAction = defineAction({
  name: "projectMedia.remove",
  auth: "tenant",
  permission: "inventory.manage",
  input: z.object({ mediaId: z.uuid() }),
  probe: (b) => ({ mediaId: b.mediaId }),
  handler: ({ tx, ctx, input, actor }) => removeMedia(tx, ctx, actor, input.mediaId),
});
