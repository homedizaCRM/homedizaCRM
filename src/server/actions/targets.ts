"use server";
import {
  approveIncentives,
  approveInput,
  cancelIncentive,
  cancelIncentiveInput,
  copyTargets,
  copyTargetsInput,
  payIncentive,
  payInput,
  planInput,
  saveIncentivePlan,
  setTarget,
  targetInput,
  workOutIncentives,
  workOutInput,
} from "@/server/domain/targets";
import { defineAction } from "@/server/ops/define";

export const setTargetAction = defineAction({
  name: "targets.set",
  auth: "tenant",
  permission: "target.manage",
  input: targetInput,
  probe: (b) => ({
    userId: b.agentUserId,
    month: "2026-12",
    visits: 10,
    bookings: 2,
    value: "2 Cr",
  }),
  handler: ({ tx, ctx, input, actor }) => setTarget(tx, ctx, actor, input),
});

export const copyTargetsAction = defineAction({
  name: "targets.copy",
  auth: "tenant",
  permission: "target.manage",
  input: copyTargetsInput,
  // Copies only inside the caller's firm (RLS); there is no other id to aim at.
  probe: () => ({ month: "2026-12" }),
  handler: ({ tx, ctx, input, actor }) => copyTargets(tx, ctx, actor, input),
});

export const saveIncentivePlanAction = defineAction({
  name: "incentives.plan",
  auth: "tenant",
  permission: "incentive.manage",
  input: planInput,
  probe: null,
  probeExemptReason: "Updates the caller's own firm settings row only; it takes no record id.",
  handler: ({ tx, input, actor }) => saveIncentivePlan(tx, actor, input),
});

export const workOutIncentivesAction = defineAction({
  name: "incentives.workOut",
  auth: "tenant",
  permission: "incentive.manage",
  input: workOutInput,
  probe: null,
  probeExemptReason:
    "Works out the caller's own firm's month from its own bookings; it takes no record id.",
  handler: ({ tx, ctx, input, actor }) => workOutIncentives(tx, ctx, actor, input),
});

export const approveIncentivesAction = defineAction({
  name: "incentives.approve",
  auth: "tenant",
  permission: "incentive.manage",
  input: approveInput,
  probe: (b) => ({ ids: [b.incentiveId] }),
  handler: ({ tx, ctx, input, actor }) => approveIncentives(tx, ctx, actor, input),
});

export const payIncentiveAction = defineAction({
  name: "incentives.pay",
  auth: "tenant",
  permission: "incentive.manage",
  input: payInput,
  probe: (b) => ({ id: b.incentiveId, paidOn: "2026-12-01", reference: "probe" }),
  handler: ({ tx, ctx, input, actor }) => payIncentive(tx, ctx, actor, input),
});

export const cancelIncentiveAction = defineAction({
  name: "incentives.cancel",
  auth: "tenant",
  permission: "incentive.manage",
  input: cancelIncentiveInput,
  probe: (b) => ({ id: b.incentiveId, reason: "probe" }),
  handler: ({ tx, ctx, input, actor }) => cancelIncentive(tx, ctx, actor, input),
});
