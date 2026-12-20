/**
 * M16 workflow builder. A workflow is a firm's rule: a trigger on a lead, optional conditions and up
 * to 10 steps (wait, then create a task, send a WhatsApp template or notify). A run is one lead
 * going through a workflow; it holds the lead id, the next step and plain step outcomes, no
 * personal data. Runs go with their lead (ON DELETE CASCADE) and are pruned by the retention job.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  RUN_STATUSES,
  WORKFLOW_TRIGGERS,
  type StepOutcome,
  type WorkflowConditions,
  type WorkflowStep,
} from "@/lib/workflows";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";

export const workflowTrigger = pgEnum("workflow_trigger", WORKFLOW_TRIGGERS);
export const workflowRunStatus = pgEnum("workflow_run_status", RUN_STATUSES);

export const workflows = pgTable(
  "workflows",
  {
    id: pk(),
    tenantId: tenantId(),
    name: text().notNull(),
    enabled: boolean().notNull().default(false),
    /** M17: when it was last switched on; sweep triggers only react to moments after this. */
    enabledAt: timestamp({ withTimezone: true }),
    trigger: workflowTrigger().notNull(),
    conditions: jsonb()
      .$type<WorkflowConditions>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    steps: jsonb()
      .$type<WorkflowStep[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Stop the run when the lead is won or lost before a step is due. */
    stopWhenClosed: boolean().notNull().default(true),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("workflows_trigger_idx").on(t.tenantId, t.trigger, t.enabled), tenantIsolation()],
);

export const workflowRuns = pgTable(
  "workflow_runs",
  {
    id: pk(),
    tenantId: tenantId(),
    workflowId: uuid().notNull(),
    leadId: uuid().notNull(),
    /** M17: what a sweep run is about (task or payment id; for idle leads, the lead). */
    subjectId: uuid(),
    /** M17: a test run on one lead: waits are skipped and the rule may be off. */
    test: boolean().notNull().default(false),
    status: workflowRunStatus().notNull().default("waiting"),
    /** Index of the next step to run. */
    stepIndex: integer().notNull().default(0),
    nextAt: timestamp({ withTimezone: true }),
    log: jsonb()
      .$type<StepOutcome[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** Why the run stopped early (a reason key, never personal data). */
    stopReason: text(),
    createdAt: createdAt(),
    finishedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    index("workflow_runs_due_idx").on(t.tenantId, t.status, t.nextAt),
    index("workflow_runs_workflow_idx").on(t.tenantId, t.workflowId, t.createdAt),
    index("workflow_runs_subject_idx").on(t.tenantId, t.workflowId, t.subjectId),
    // One waiting run per workflow and lead: a second trigger while it waits does not double up.
    uniqueIndex("workflow_runs_waiting_uq")
      .on(t.workflowId, t.leadId)
      .where(sql`status = 'waiting' AND NOT test`),
    tenantIsolation(),
  ],
);
