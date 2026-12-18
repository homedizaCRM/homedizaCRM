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
