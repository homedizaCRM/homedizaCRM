/** Value lists for follow-ups (M4), shared by database enums, Zod schemas and the UI. */
export const TASK_KINDS = [
  "call",
  "follow_up",
  "whatsapp",
  "meeting",
  "documents",
  "other",
] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

export const TASK_PRIORITIES = ["normal", "high"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const VISIT_STATUSES = ["scheduled", "confirmed", "done", "no_show", "cancelled"] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];
export const OPEN_VISIT_STATUSES: readonly VisitStatus[] = ["scheduled", "confirmed"];

/** How the buyer felt after the visit. */
export const VISIT_INTEREST = ["hot", "warm", "cold", "not_interested"] as const;
export type VisitInterest = (typeof VISIT_INTEREST)[number];

export const CALL_STATUSES = [
  "initiated",
  "ringing",
  "in_progress",
  "completed",
  "no_answer",
  "busy",
  "failed",
] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

export const CALL_OUTCOMES = [
  "interested",
  "call_back",
  "visit_planned",
  "not_interested",
  "no_answer",
  "busy",
  "switched_off",
  "wrong_number",
] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
/** Outcomes where nobody spoke; they do not count as a first response. */
export const UNREACHED_OUTCOMES: readonly CallOutcome[] = [
  "no_answer",
  "busy",
  "switched_off",
  "wrong_number",
];

export const MESSAGE_STATUSES = [
  "queued",
  "sending",
  "sent",
  "delivered",
  "read",
  "failed",
] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];
/** Status only moves forward (a late "delivered" never overwrites "read"). */
export const MESSAGE_RANK: Record<MessageStatus, number> = {
  queued: 0,
  sending: 1,
  sent: 2,
  delivered: 3,
  read: 4,
  failed: 5,
};

export const TEMPLATE_CATEGORIES = ["utility", "marketing"] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];
export const TEMPLATE_LANGUAGES = ["en", "hi", "gu"] as const;
export type TemplateLanguage = (typeof TEMPLATE_LANGUAGES)[number];

/** What a template placeholder {{n}} is filled with. Values are resolved on the server only. */
export const TEMPLATE_FIELDS = [
  "lead.first_name",
  "lead.name",
  "agent.name",
  "firm.name",
  "project.name",
  "visit.date",
  "visit.time",
  "share.link",
  "custom",
] as const;
export type TemplateField = (typeof TEMPLATE_FIELDS)[number];
export type TemplateVariable = { field: TemplateField; fallback: string | null };

/** Saved lead filters ("smart lists"). Only fields the lead list understands. */
export const SMART_LIST_FILTERS = [
  "view",
  "stage",
  "owner",
  "source",
  "tag",
  "idle",
  "followup",
] as const;
/** "followup": overdue = an open task past due; none = open lead without an open task. */
export const FOLLOWUP_FILTERS = ["overdue", "today", "none", "visit", "no_feedback"] as const;
export type FollowupFilter = (typeof FOLLOWUP_FILTERS)[number];

export const PICKUP_RETENTION_DAYS = 30;
export const MAX_SMART_LISTS = 20;
