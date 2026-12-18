"use server";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { diff, record } from "@/server/audit";
import { leads, pipelineStages, pipelines } from "@/server/db/schema";
import { stageOf } from "@/server/domain/leads";
import { defineAction } from "@/server/ops/define";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import type { Tx } from "@/server/db/client";
import { STAGE_CATEGORIES, STAGE_TONES } from "@/lib/lead-options";
import { uuidv7 } from "@/lib/uuid";
import { noAadhaar } from "@/lib/validation";

const stageName = z.string().trim().min(1).max(40).pipe(noAadhaar);

async function stagesOf(tx: Tx, pipelineId: string) {
  return tx
    .select()
    .from(pipelineStages)
    .where(eq(pipelineStages.pipelineId, pipelineId))
    .orderBy(asc(pipelineStages.position));
}

async function assertUniqueName(tx: Tx, pipelineId: string, name: string, exceptId?: string) {
  const clash = await tx
    .select({ id: pipelineStages.id })
    .from(pipelineStages)
    .where(
      and(
        eq(pipelineStages.pipelineId, pipelineId),
        sql`lower(${pipelineStages.name}) = lower(${name})`,
        exceptId ? ne(pipelineStages.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (clash[0])
    throw new ValidationError("A stage with this name exists.", { name: ["Already used."] });
}

export const addStage = defineAction({
  name: "pipelines.addStage",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({
    pipelineId: z.uuid(),
    name: stageName,
    category: z.enum(STAGE_CATEGORIES).default("open"),
    tone: z.enum(STAGE_TONES).default("sky"),
  }),
  probe: (b) => ({ pipelineId: b.pipelineId, name: "Probe stage" }),
  handler: async ({ tx, ctx, input, actor }) => {
    const p = (
      await tx.select().from(pipelines).where(eq(pipelines.id, input.pipelineId)).limit(1)
    )[0];
    if (!p) throw new NotFoundError();
    const stages = await stagesOf(tx, p.id);
    if (stages.length >= 20) throw new ValidationError("A pipeline can have up to 20 stages.");
    await assertUniqueName(tx, p.id, input.name);
    // New open stages go before the first closed stage; closed stages go last.
    const firstClosed = stages.find((s) => s.category !== "open");
    const position =
      input.category === "open" && firstClosed ? firstClosed.position : stages.length;
    if (input.category === "open" && firstClosed) {
      await tx
        .update(pipelineStages)
        .set({ position: sql`${pipelineStages.position} + 1` })
        .where(
          and(eq(pipelineStages.pipelineId, p.id), sql`${pipelineStages.position} >= ${position}`),
        );
    }
    const id = uuidv7();
    await tx.insert(pipelineStages).values({
      id,
      tenantId: ctx.tenantId,
      pipelineId: p.id,
      name: input.name,
      category: input.category,
      tone: input.tone,
      position,
    });
    await record(tx, actor, {
      action: "pipeline.stage_create",
      entityType: "pipeline",
      entityId: p.id,
      after: { stageId: id, name: input.name, category: input.category, tone: input.tone },
    });
    return { id };
  },
});

export const updateStage = defineAction({
  name: "pipelines.updateStage",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({
    stageId: z.uuid(),
    name: stageName,
    category: z.enum(STAGE_CATEGORIES),
    tone: z.enum(STAGE_TONES),
  }),
  probe: (b) => ({ stageId: b.stageId, name: "Hijacked", category: "open", tone: "sky" }),
  handler: async ({ tx, input, actor }) => {
    const s = await stageOf(tx, input.stageId).catch(() => {
      throw new NotFoundError();
    });
    await assertUniqueName(tx, s.pipelineId, input.name, s.id);
    if (s.category === "open" && input.category !== "open") {
      const open = (await stagesOf(tx, s.pipelineId)).filter((x) => x.category === "open");
      if (open.length <= 1) throw new ValidationError("Keep at least one open stage.");
    }
    const next = { name: input.name, category: input.category, tone: input.tone };
    await tx.update(pipelineStages).set(next).where(eq(pipelineStages.id, s.id));
    if (s.category !== input.category) {
      // Leads in this stage follow its new meaning (closed leads get a closed date).
      await tx
        .update(leads)
        .set({ closedAt: input.category === "open" ? null : new Date() })
        .where(eq(leads.stageId, s.id));
    }
    await record(tx, actor, {
      action: "pipeline.stage_update",
      entityType: "pipeline",
      entityId: s.pipelineId,
      ...diff(
        { stageId: s.id, name: s.name, category: s.category, tone: s.tone },
        { stageId: s.id, ...next },
      ),
    });
    return { id: s.id };
  },
});

export const moveStage = defineAction({
  name: "pipelines.moveStage",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ stageId: z.uuid(), direction: z.enum(["up", "down"]) }),
  probe: (b) => ({ stageId: b.stageId, direction: "up" }),
  handler: async ({ tx, input, actor }) => {
    const s = await stageOf(tx, input.stageId).catch(() => {
      throw new NotFoundError();
    });
    const stages = await stagesOf(tx, s.pipelineId);
    const i = stages.findIndex((x) => x.id === s.id);
    const j = input.direction === "up" ? i - 1 : i + 1;
    const other = stages[j];
    if (!other) return { id: s.id };
    await tx
      .update(pipelineStages)
      .set({ position: other.position })
      .where(eq(pipelineStages.id, s.id));
    await tx
      .update(pipelineStages)
      .set({ position: s.position })
      .where(eq(pipelineStages.id, other.id));
    await record(tx, actor, {
      action: "pipeline.stage_move",
      entityType: "pipeline",
      entityId: s.pipelineId,
      before: { stageId: s.id, position: s.position },
      after: { stageId: s.id, position: other.position },
    });
    return { id: s.id };
  },
});

export const deleteStage = defineAction({
  name: "pipelines.deleteStage",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ stageId: z.uuid(), moveToStageId: z.uuid() }),
  probe: (b) => ({ stageId: b.stageId, moveToStageId: b.stageId }),
  handler: async ({ tx, input, actor }) => {
    const s = await stageOf(tx, input.stageId).catch(() => {
      throw new NotFoundError();
    });
    const target = await stageOf(tx, input.moveToStageId).catch(() => {
      throw new NotFoundError();
    });
    if (target.id === s.id || target.pipelineId !== s.pipelineId)
      throw new ValidationError("Pick another stage for its leads.", {
        moveToStageId: ["Pick another stage."],
      });
    const stages = await stagesOf(tx, s.pipelineId);
    if (s.category === "open" && stages.filter((x) => x.category === "open").length <= 1)
      throw new ValidationError("Keep at least one open stage.");
    const moved = await tx
      .update(leads)
      .set({
        stageId: target.id,
        stageChangedAt: new Date(),
        closedAt: target.category === "open" ? null : new Date(),
      })
      .where(eq(leads.stageId, s.id))
      .returning({ id: leads.id });
    await tx.delete(pipelineStages).where(eq(pipelineStages.id, s.id));
    await record(tx, actor, {
      action: "pipeline.stage_delete",
      entityType: "pipeline",
      entityId: s.pipelineId,
      before: { stageId: s.id, name: s.name },
      after: { movedTo: target.id, leadsMoved: moved.length },
    });
    return { id: s.id, leadsMoved: moved.length };
  },
});
