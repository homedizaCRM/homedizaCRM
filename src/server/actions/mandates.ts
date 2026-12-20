"use server";
import {
  createMandate,
  deleteMandate,
  mandateInput,
  mandateUnitsInput,
  mandateUpdateInput,
  setMandateUnits,
  updateMandate,
} from "@/server/domain/mandates";
import { defineAction } from "@/server/ops/define";
import { z } from "zod";

// ---- Developer mandates (M15) ----------------------------------------------------------------------

export const createMandateAction = defineAction({
  name: "mandates.create",
  auth: "tenant",
  permission: "mandate.manage",
  input: mandateInput,
  probe: (b) => ({
    projectId: b.projectId,
    developerId: b.developerId,
    startsOn: "2030-01-01",
    endsOn: "2030-12-31",
    targetUnits: 5,
    commissionSlabs: [{ fromUnit: 1, percent: "2" }],
  }),
  handler: ({ tx, ctx, input, actor }) => createMandate(tx, ctx, actor, input),
});

export const updateMandateAction = defineAction({
  name: "mandates.update",
  auth: "tenant",
  permission: "mandate.manage",
  input: mandateUpdateInput,
  probe: (b) => ({
    id: b.mandateId,
    projectId: b.projectId,
    startsOn: "2026-04-01",
    endsOn: "2027-06-30",
    targetUnits: 25,
  }),
  handler: ({ tx, ctx, input, actor }) => updateMandate(tx, ctx, actor, input),
});

export const deleteMandateAction = defineAction({
  name: "mandates.delete",
  auth: "tenant",
  permission: "mandate.manage",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.mandateId }),
  handler: ({ tx, input, actor }) => deleteMandate(tx, actor, input.id),
});

export const setMandateUnitsAction = defineAction({
  name: "mandates.setUnits",
  auth: "tenant",
  permission: "mandate.manage",
  input: mandateUnitsInput,
  probe: (b) => ({ mandateId: b.mandateId, unitIds: [b.unitId] }),
  handler: ({ tx, input, actor }) => setMandateUnits(tx, actor, input),
});
