import { z } from "zod";
import { LEAD_PURPOSES, LEAD_SOURCES } from "./lead-options";

/** M24 campaigns and ad spend. */
export const CAMPAIGN_CHANNELS = ["whatsapp", "email"] as const;
export type CampaignChannel = (typeof CAMPAIGN_CHANNELS)[number];
export const CAMPAIGN_STATUSES = ["draft", "scheduled", "sending", "sent", "cancelled"] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];
export const RECIPIENT_STATUSES = ["queued", "sent", "skipped", "failed"] as const;
export type RecipientStatus = (typeof RECIPIENT_STATUSES)[number];
/** Why a person was left out at send time. */
export const SKIP_REASONS = ["no_consent", "no_phone", "no_email", "gone", "error"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

/** Most people one campaign may go to. */
export const MAX_RECIPIENTS = 5000;
/** Scheduled campaigns go out at this hour (IST) on the chosen day. */
export const SCHEDULE_HOUR_IST = 10;
/** Days after a campaign is sent that visits and bookings count towards it. */
export const RESULT_WINDOW_DAYS = 30;
/** Months a finished campaign's list of people is kept before retention deletes it. */
export const RECIPIENT_KEEP_MONTHS = 24;

const isoDate = z.iso.date();

/** Who a campaign goes to: lead filters, ANDed together; an empty list means "any". */
export const audienceSchema = z.object({
  view: z.enum(["open", "won", "lost", "all"]).default("open"),
  stageIds: z.array(z.uuid()).max(30).default([]),
  sources: z.array(z.enum(LEAD_SOURCES)).max(LEAD_SOURCES.length).default([]),
  purposes: z.array(z.enum(LEAD_PURPOSES)).max(LEAD_PURPOSES.length).default([]),
  bhk: z.array(z.number().int().min(1).max(10)).max(10).default([]),
  localities: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  tags: z.array(z.string().trim().toLowerCase().min(1).max(30)).max(20).default([]),
  ownerIds: z.array(z.uuid()).max(50).default([]),
  createdFrom: isoDate.nullable().default(null),
  createdTo: isoDate.nullable().default(null),
  /** No activity for at least this many days (to wake up quiet leads). */
  idleDays: z.number().int().min(1).max(365).nullable().default(null),
});
export type Audience = z.output<typeof audienceSchema>;
export const EMPTY_AUDIENCE: Audience = audienceSchema.parse({});

/** Email placeholders a campaign body may use; filled on the server. */
export const EMAIL_FIELDS = ["first_name", "name", "agent_name", "firm_name"] as const;

/** Fill {{first_name}} and friends; unknown placeholders are left out. Pure, for tests. */
export function fillEmail(
  text: string,
  v: { name: string; agentName: string; firmName: string },
): string {
  const first = v.name.trim().split(/\s+/)[0] || "there";
  const map: Record<string, string> = {
    first_name: first,
    name: v.name.trim() || "there",
    agent_name: v.agentName,
    firm_name: v.firmName,
  };
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => map[k] ?? "");
}

/** "YYYY-MM" month range check; from ≤ to, at most 24 months. */
export const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Pick a month.");

export function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split("-").map(Number) as [number, number];
  const [ty, tm] = to.split("-").map(Number) as [number, number];
  return (ty - fy) * 12 + (tm - fm) + 1;
}

/** Cost per thing, in paise (null when there is nothing to divide by). */
export const costPer = (spend: bigint, n: number): bigint | null =>
  n > 0 && spend > 0n ? spend / BigInt(n) : null;

/** Brokerage earned for each rupee spent, to one decimal ("4.2"). */
export function returnMultiple(brokerage: bigint, spend: bigint): string | null {
  if (spend <= 0n) return null;
  return (Number((brokerage * 10n) / spend) / 10).toFixed(1);
}
