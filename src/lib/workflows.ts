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
] as const;
export type WorkflowTrigger = (typeof WORKFLOW_TRIGGERS)[number];

export const WORKFLOW_ACTIONS = ["task", "whatsapp", "notify"] as const;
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
