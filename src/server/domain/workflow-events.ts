import "server-only";
import { after } from "next/server";
import { and, eq } from "drizzle-orm";
import type { Tx } from "@/server/db/client";
import { leads, workflowRuns, workflows } from "@/server/db/schema";
import type { WorkflowTrigger } from "@/lib/workflows";
import { uuidv7 } from "@/lib/uuid";

/**
 * M16: start the firm's enabled workflows for a lead event. Called inside the transaction that
 * made the change, so a rolled-back change starts nothing. Only inserts runs; the steps run later
 * (runDueWorkflows), outside the user's request, with the firm's own rights. Kept free of other
 * domain imports so the timeline (addActivity) can call it.
 */
export async function startWorkflows(
  tx: Tx,
  tenantId: string,
  leadId: string,
  trigger: WorkflowTrigger,
) {
  const rules = await tx
    .select()
    .from(workflows)
    .where(and(eq(workflows.trigger, trigger), eq(workflows.enabled, true)));
  if (!rules.length) return 0;
  const [lead] = await tx
    .select({ stageId: leads.stageId, source: leads.source })
    .from(leads)
    .where(eq(leads.id, leadId));
  if (!lead) return 0;
  const now = Date.now();
  let started = 0;
  let soon = false;
  for (const w of rules) {
    const first = w.steps[0];
    if (!first) continue;
    if (
      trigger === "stage_changed" &&
      w.conditions.stageId &&
      w.conditions.stageId !== lead.stageId
    )
      continue;
    if (
      trigger === "lead_created" &&
      w.conditions.sources?.length &&
      !w.conditions.sources.includes(lead.source)
    )
      continue;
    const made = await tx
      .insert(workflowRuns)
      .values({
        id: uuidv7(),
        tenantId,
        workflowId: w.id,
        leadId,
        nextAt: new Date(now + first.delayMinutes * 60_000),
      })
      .onConflictDoNothing()
      .returning({ id: workflowRuns.id });
    if (made.length) {
      started++;
      if (first.delayMinutes === 0) soon = true;
    }
  }
  if (soon) kick(tenantId);
  return started;
}

/** Steps due now run right after the response; the worker (every 5 minutes) is the backstop. */
function kick(tenantId: string) {
  try {
    after(async () => {
      const { runDueWorkflows } = await import("./workflows");
      await runDueWorkflows(tenantId).catch((e: unknown) =>
        console.error("[workflows] run failed", e instanceof Error ? e.name : "unknown"),
      );
    });
  } catch {
    // Outside a request (worker, tests, scripts): the worker picks the run up.
  }
}
