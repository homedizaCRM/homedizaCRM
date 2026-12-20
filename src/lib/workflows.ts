/**
 * M16 workflow builder: "when this happens to a lead, do these steps". Shared by the server (engine,
 * validation) and the builder screen. A workflow holds no personal data, only ids and the firm's own
 * wording; a run holds a lead id and step outcomes.
 */

export const WORKFLOW_TRIGGERS = [
  "lead_created",
  "stage_changed",
  "visit_done",
  "visit_no_show",
  "booking_created",
  // M17: found by a sweep rather than an event.
  "lead_idle",
  "task_overdue",
  "payment_due",
] as const;
export type WorkflowTrigger = (typeof WORKFLOW_TRIGGERS)[number];

export const WORKFLOW_ACTIONS = ["task", "whatsapp", "notify", "assign", "stage"] as const;
/** Triggers found by the sweep; each run names what it is about (a task, a payment, an idle spell). */
export const SWEEP_TRIGGERS = ["lead_idle", "task_overdue", "payment_due"] as const;
export const isSweepTrigger = (t: WorkflowTrigger) =>
  (SWEEP_TRIGGERS as readonly string[]).includes(t);

/** Bounds for the sweep conditions. */
export const IDLE_DAYS = { min: 1, max: 90, default: 7 } as const;
export const OVERDUE_HOURS = { min: 0, max: 168, default: 4 } as const;
export const DUE_IN_DAYS = { min: 0, max: 30, default: 3 } as const;

export type WorkflowActionKind = (typeof WORKFLOW_ACTIONS)[number];

export const NOTIFY_TARGETS = ["lead_owner", "managers"] as const;
export type NotifyTarget = (typeof NOTIFY_TARGETS)[number];

export const RUN_STATUSES = ["waiting", "done", "cancelled", "failed"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** Limits: a firm's rules stay small enough to read, and nothing waits longer than a month. */
export const MAX_WORKFLOWS = 50;
export const MAX_STEPS = 10;
export const MAX_DELAY_MINUTES = 30 * 24 * 60;

export type WorkflowConditions = {
  /** stage_changed: only when the lead enters this stage. */
  stageId?: string | null;
  /** lead_created: only leads from these sources (empty = any). */
  sources?: string[];
  /** lead_idle: open leads with no timeline entry for this many days. */
  idleDays?: number;
  /** task_overdue: open tasks this many hours past due. */
  overdueHours?: number;
  /** payment_due: buyer instalments due in this many days and not fully received. */
  dueInDays?: number;
};

export type WorkflowStep = { delayMinutes: number } & (
  | {
      kind: "task";
      title: string;
      taskKind: string;
      priority: string;
      /** Due this many hours after the step runs. */
      dueInHours: number;
    }
  | { kind: "whatsapp"; templateId: string }
  | { kind: "notify"; to: NotifyTarget; text: string }
  /** M17: hand the lead to this member (skipped when they left the firm). */
  | { kind: "assign"; userId: string }
  /** M17: move the lead to this stage (same pipeline only). Starts no stage workflows. */
  | { kind: "stage"; stageId: string }
);

export type StepOutcome = {
  step: number;
  at: string;
  outcome: "done" | "skipped";
  /** A reason key (never personal data), e.g. no_consent, no_phone, template_off. */
  reason?: string;
};

/** Split minutes into the largest whole unit for the builder ("2 days", "3 hours", "now"). */
export function delayParts(minutes: number): { n: number; unit: "minutes" | "hours" | "days" } {
  if (minutes > 0 && minutes % 1440 === 0) return { n: minutes / 1440, unit: "days" };
  if (minutes > 0 && minutes % 60 === 0) return { n: minutes / 60, unit: "hours" };
  return { n: minutes, unit: "minutes" };
}

export const UNIT_MINUTES = { minutes: 1, hours: 60, days: 1440 } as const;
