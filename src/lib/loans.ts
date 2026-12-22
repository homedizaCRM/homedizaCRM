import { z } from "zod";

/** M25 home loan desk: one loan file per booking, from documents to the last disbursal. */
export const LOAN_CASE_STATUSES = [
  "docs_pending",
  "applied",
  "sanctioned",
  "disbursing",
  "disbursed",
  "rejected",
  "withdrawn",
] as const;
export type LoanCaseStatus = (typeof LOAN_CASE_STATUSES)[number];
/** The happy path, in order (rejected and withdrawn close a file). */
export const LOAN_STEPS = [
  "docs_pending",
  "applied",
  "sanctioned",
  "disbursing",
  "disbursed",
] as const;
export const LOAN_OPEN: readonly LoanCaseStatus[] = [
  "docs_pending",
  "applied",
  "sanctioned",
  "disbursing",
];
export const isLoanOpen = (s: LoanCaseStatus) => LOAN_OPEN.includes(s);

/** Documents banks ask for. Only "received" is tracked: no numbers or copies are kept here. */
export const LOAN_DOCS = [
  "pan",
  "aadhaar",
  "photos",
  "salary_slips",
  "bank_statement",
  "itr",
  "allotment_letter",
  "cost_sheet",
  "own_contribution",
  "developer_noc",
] as const;
export type LoanDoc = (typeof LOAN_DOCS)[number];

export const loanChecklistItem = z.object({
  key: z.string().regex(/^(?:[a-z_]{2,30}|c_[0-9a-z]{6,12})$/),
  /** Only custom items carry a label; standard ones are translated from the key. */
  label: z.string().trim().max(60).nullable().default(null),
  done: z.boolean().default(false),
  doneOn: z.iso.date().nullable().default(null),
});
export type LoanChecklistItem = z.output<typeof loanChecklistItem>;
export const loanChecklist = z.array(loanChecklistItem).max(30);

export const defaultChecklist = (): LoanChecklistItem[] =>
  LOAN_DOCS.map((key) => ({ key, label: null, done: false, doneOn: null }));

/** The loan desk filters. */
export const DESK_VIEWS = ["open", "due", "done", "closed"] as const;

/** Days before a sanction letter runs out that the file's owner is reminded. */
export const SANCTION_WARN_DAYS = 15;

/** Monthly EMI in paise for a principal, an annual rate in basis points (8.5 % = 850) and months. */
export function emiPaise(principal: bigint, rateBps: number, months: number): bigint {
  if (principal <= 0n || months <= 0) return 0n;
  const p = Number(principal);
  if (rateBps <= 0) return BigInt(Math.round(p / months));
  const r = rateBps / 10000 / 12;
  const f = Math.pow(1 + r, months);
  return BigInt(Math.round((p * r * f) / (f - 1)));
}

/** The bank's referral fee to the firm: a rate (basis points) of the amount paid out. */
export const loanFeePaise = (base: bigint, bps: number) => (base * BigInt(bps)) / 10000n;

/** "8.5 %" style rate from basis points. */
export const rateLabel = (bps: number) => `${(bps / 100).toFixed(2).replace(/\.?0+$/, "")} %`;

/** The booking's own loan fields follow the loan file. */
export function bookingLoanStatus(
  s: LoanCaseStatus,
): "applied" | "sanctioned" | "disbursed" | null {
  if (s === "applied") return "applied";
  if (s === "sanctioned" || s === "disbursing") return "sanctioned";
  if (s === "disbursed") return "disbursed";
  return null;
}

/** A yyyy-mm-dd day key moved by whole days. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
