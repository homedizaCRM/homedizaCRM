/** Value lists shared by the database enums, Zod schemas and the UI. Labels live in messages/en.json. */
export const LEAD_SOURCES = [
  "walk_in",
  "website",
  "portal",
  "social",
  "referral",
  "channel_partner",
  "cold_call",
  "campaign",
  "missed_call",
  // M29: the buyer wrote to the firm's WhatsApp number first.
  "whatsapp",
  "other",
] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const LEAD_PURPOSES = ["buy", "rent", "invest"] as const;
export type LeadPurpose = (typeof LEAD_PURPOSES)[number];

export const POSSESSION_TIMELINES = [
  "immediate",
  "within_3m",
  "within_6m",
  "within_12m",
  "flexible",
] as const;
export type PossessionTimeline = (typeof POSSESSION_TIMELINES)[number];

export const PROPERTY_TYPES = [
  "apartment",
  "villa",
  "row_house",
  "plot",
  "penthouse",
  "office",
  "shop",
] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const CONSENT_PURPOSES = ["servicing", "marketing", "whatsapp"] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

export const CONSENT_SOURCES = [
  "walk_in",
  "call",
  "form",
  "portal",
  "import",
  "channel_partner",
  // M29: the buyer wrote to the firm on WhatsApp.
  "whatsapp",
] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];

export const STAGE_CATEGORIES = ["open", "won", "lost"] as const;
export type StageCategory = (typeof STAGE_CATEGORIES)[number];

export const STAGE_TONES = [
  "sky",
  "emerald",
  "amber",
  "orange",
  "rose",
  "violet",
  "neutral",
] as const;
export type StageTone = (typeof STAGE_TONES)[number];

export const BHK_OPTIONS = [1, 2, 3, 4, 5] as const;

export const LANGUAGES = ["en", "gu", "hi"] as const;

/** Fields a spreadsheet column can be mapped to on import. */
export const IMPORT_FIELDS = [
  "name",
  "phone",
  "altPhone",
  "email",
  "source",
  "subSource",
  "budgetMin",
  "budgetMax",
  "bhk",
  "propertyType",
  "localities",
  "tags",
  "note",
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export const MAX_IMPORT_ROWS = 5000;
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;
export const DOCUMENT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
export const VOICE_TYPES = ["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg"] as const;

/** Where inbound leads arrive from (M3). Each source has its own secret URL. */
export const INBOUND_CHANNELS = [
  "web_form",
  "google_ads",
  "meta",
  "portal_email",
  "missed_call",
  "webhook",
] as const;
export type InboundChannel = (typeof INBOUND_CHANNELS)[number];

export const INBOUND_STATUSES = [
  "received",
  "created",
  "re_enquiry",
  "invalid",
  "failed",
  "test",
] as const;
export type InboundStatus = (typeof INBOUND_STATUSES)[number];

/** Portals whose lead-notification emails we parse. */
export const PORTALS = ["99acres", "magicbricks", "housing", "other"] as const;
export type Portal = (typeof PORTALS)[number];

export const ROUTING_STRATEGIES = ["round_robin", "single"] as const;
export type RoutingStrategy = (typeof ROUTING_STRATEGIES)[number];

export const NOTIFICATION_KINDS = [
  "lead_assigned",
  "sla_breach",
  "re_enquiry",
  "task_assigned",
  "visit_assigned",
  "payment_due",
  "invoice_overdue",
  "billing",
  "booking_tentative",
  "visit_feedback",
  "lease_renewal",
  "lease_ended",
  "rent_due",
  "message_failed",
  "mandate_ending",
  "mandate_ended",
  "workflow",
  "hold_request",
  "partner_payout",
  "collection_followup",
  "loan_followup",
  // M27: a Hot lead cooled down.
  "lead_cooled",
  // M28: a buyer accepted or declined a booking paper.
  "paper_answered",
  // M29: a buyer wrote on WhatsApp.
  "wa_message",
  "visit_rated",
  // M34: leads handed over to you, or handed back after leave.
  "handover",
  // M36: a lost lead of yours was reopened for another try.
  "winback",
  // M42: a possession date is 30 or 7 days away, or a buyer reported a snag.
  "possession_due",
  "snag_reported",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const MAX_INBOUND_BYTES = 256 * 1024;
