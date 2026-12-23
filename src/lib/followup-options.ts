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
  // M29: a buyer's message that reached the firm.
  "received",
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
  received: 0,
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
  "payment.label",
  "payment.amount",
  "payment.due_date",
  "buyer.link",
  "quote.link",
  "visit.rating_link",
  "price.news",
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

/**
 * Why a WhatsApp message failed, in words a broker can act on (M14). The stored error is the
 * provider code and title only (never the recipient), e.g. "131026 undeliverable" or "network".
 */
export const MESSAGE_FAIL_REASONS = [
  "no_phone",
  "not_configured",
  "not_on_whatsapp",
  "window",
  "template",
  "opted_out",
  "rate_limit",
  "auth",
  "network",
  "other",
] as const;
export type MessageFailReason = (typeof MESSAGE_FAIL_REASONS)[number];

export function failReason(error: string | null | undefined): MessageFailReason {
  if (!error) return "other";
  if (error === "no_phone") return "no_phone";
  if (error === "not_configured") return "not_configured";
  if (error === "network") return "network";
  const code = Number(error.split(/\s/)[0]);
  if (!Number.isFinite(code)) return "other";
  if (code === 131026) return "not_on_whatsapp";
  if (code === 131047) return "window";
  if (code === 131050) return "opted_out";
  if (code === 429 || code === 130429 || code === 131048 || code === 131056) return "rate_limit";
  if (code === 190 || code === 401 || code === 403 || code === 10 || code === 200) return "auth";
  if (code >= 132000 && code < 133000) return "template";
  return "other";
}
