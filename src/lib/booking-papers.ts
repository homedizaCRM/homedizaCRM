/**
 * M28 booking papers: shared by the server and the screens.
 *
 * From a booking the firm makes a booking form or an allotment letter. Its wording comes from the
 * firm's template (or the built-in one), with {{placeholders}} filled from the booking. A paper is
 * a snapshot: once made, a later change to the booking or the template does not rewrite it.
 *
 * Phone, email and PAN are never placeholders: papers are shown to staff without the reveal
 * permission, and kept as JSON, so they hold no personal data beyond the buyer's name.
 */
import { z } from "zod";
import { freeText } from "./validation";

export const PAPER_KINDS = ["booking_form", "allotment_letter"] as const;
export type PaperKind = (typeof PAPER_KINDS)[number];

export const PAPER_STATUSES = ["draft", "sent", "accepted", "declined", "withdrawn"] as const;
export type PaperStatus = (typeof PAPER_STATUSES)[number];

/** Number prefix per kind: BF/2026-27/0001, AL/2026-27/0001. */
export const PAPER_PREFIX: Record<PaperKind, string> = {
  booking_form: "BF",
  allotment_letter: "AL",
};
export const paperNumber = (kind: PaperKind, fy: string, seq: number) =>
  `${PAPER_PREFIX[kind]}/${fy}/${String(seq).padStart(4, "0")}`;

/** The placeholders a template may use. */
export const PAPER_FIELDS = [
  "buyer.name",
  "firm.name",
  "project.name",
  "project.rera",
  "developer.name",
  "unit.tower",
  "unit.number",
  "unit.floor",
  "unit.bhk",
  "unit.carpet",
  "unit.super",
  "booking.date",
  "booking.value",
  "booking.value_words",
  "booking.agreement_date",
  "booking.possession_date",
  "agent.name",
  "paper.number",
  "paper.date",
] as const;
export type PaperField = (typeof PAPER_FIELDS)[number];
export type PaperValues = Record<PaperField, string>;

const PLACEHOLDER = /\{\{\s*([a-z_.]+)\s*\}\}/g;
/** Shown where the booking has no value. */
export const EMPTY_VALUE = "—";

export const TEMPLATE_MIN = 20;
export const TEMPLATE_MAX = 6000;

/** Placeholders in a body that we don't know. */
export function unknownPlaceholders(body: string): string[] {
  const known = new Set<string>(PAPER_FIELDS);
  const bad = new Set<string>();
  for (const m of body.matchAll(PLACEHOLDER)) if (!known.has(m[1]!)) bad.add(m[1]!);
  return [...bad];
}

/** Fill a body. Unknown placeholders cannot reach here (templates are checked when saved). */
export function renderPaperBody(body: string, values: PaperValues): string {
  return body.replace(PLACEHOLDER, (_, k: string) => {
    const v = (values as Record<string, string | undefined>)[k];
    return v && v.trim() ? v : EMPTY_VALUE;
  });
}

/** Paragraphs of a filled body: split on blank lines, single newlines kept as spaces. */
export function paragraphs(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);
}

export const paperTemplateInput = z.object({
  kind: z.enum(PAPER_KINDS),
  body: freeText(TEMPLATE_MAX)
    .pipe(z.string().min(TEMPLATE_MIN, `Write at least ${TEMPLATE_MIN} characters.`))
    .superRefine((v, c) => {
      const bad = unknownPlaceholders(v);
      if (bad.length)
        c.addIssue({
          code: "custom",
          message: `Unknown placeholder: ${bad.map((b) => `{{${b}}}`).join(", ")}`,
        });
    }),
});

/** A buyer's reason for not accepting. */
export const declineReason = freeText(500).pipe(z.string().min(3, "Tell us what to change."));

export const DEFAULT_BODIES: Record<PaperKind, string> = {
  booking_form: `{{buyer.name}} (the buyer) books flat {{unit.number}}, {{unit.tower}}, in {{project.name}} (RERA {{project.rera}}), developed by {{developer.name}}, through {{firm.name}}.

The agreement value is {{booking.value}} ({{booking.value_words}}), as on {{booking.date}}. GST, stamp duty, registration and other government charges are extra unless the developer's cost sheet says otherwise.

The buyer will pay the developer as per the payment schedule above. Payments go only to the developer's account, never in cash to {{firm.name}} staff.

The booking is subject to the developer's allotment and to the agreement for sale that the developer and the buyer will sign. If there is any difference, the agreement for sale prevails. Cancellation and refunds follow the developer's policy and RERA rules.

By accepting this form the buyer confirms that the details above are correct.`,
  allotment_letter: `Dear {{buyer.name}},

We are pleased to confirm the allotment of flat {{unit.number}}, {{unit.tower}}, floor {{unit.floor}}, in {{project.name}} (RERA {{project.rera}}): a {{unit.bhk}} home with a carpet area of {{unit.carpet}}.

The agreement value is {{booking.value}} ({{booking.value_words}}). The payment schedule is set out above. The agreement for sale is planned for {{booking.agreement_date}} and possession for {{booking.possession_date}}, as per the developer's RERA timeline.

This letter is issued by {{firm.name}} on behalf of {{developer.name}} and is subject to the agreement for sale.

Please accept this letter to confirm the details are correct. Your relationship manager is {{agent.name}}.

Congratulations on your new home.`,
};

/** What a paper keeps: the filled values, the template body as it was, and the schedule. */
export type PaperSnapshot = {
  values: PaperValues;
  body: string;
  payments: { label: string; dueOn: string | null; amountPaise: string }[];
};

/** A one-time code to accept works this long; at most this many codes per paper in the window. */
export const ACCEPT_CODE_MINUTES = 10;
export const MAX_ACCEPT_CODES = 3;
export const ACCEPT_CODE_WINDOW_MINUTES = 15;
