import "server-only";
import { and, asc, desc, eq, gte, isNull, lt, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { TenantContext } from "@/server/context";
import { decryptOptional } from "@/server/crypto";
import type { Tx } from "@/server/db/client";
import { contacts, leads, pipelineStages, users } from "@/server/db/schema";
import { activeDefs } from "./custom-fields";
import { F, leadVisible, phoneView } from "./leads";
import { customText } from "@/lib/custom-fields";
import { formatDate, formatDateTime, formatINRFull } from "@/lib/format";
import { LEAD_SOURCES } from "@/lib/lead-options";
import { mapSeq } from "@/lib/async";

/** Rows an export may hold. Bigger firms filter first. */
export const MAX_EXPORT_ROWS = 5000;

/**
 * One CSV cell. Quotes are doubled, and a leading = + - @ (or tab / CR) is neutralised so a
 * spreadsheet never runs a cell as a formula (CSV injection).
 */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvRow = (cells: unknown[]) => cells.map(csvCell).join(",");

export type WatermarkLabels = {
  title: string;
  by: (v: { name: string; email: string; at: string }) => string;
  confidential: string;
};

/** The watermark lines on top (and the last line) of every export: who, when (IST), which firm. */
export function watermark(ctx: TenantContext, labels: WatermarkLabels, now = new Date()) {
  const at = `${formatDateTime(now)} IST`;
  return [
    csvRow([`${labels.title} · ${ctx.tenant.name}`]),
    csvRow([labels.by({ name: ctx.userName, email: ctx.email, at })]),
    csvRow([labels.confidential]),
  ];
}

/** Excel opens UTF-8 CSV correctly (₹, Gujarati names) only with a byte-order mark. */
export const toCsv = (lines: string[]) => `\uFEFF${lines.join("\r\n")}\r\n`;

export const leadExportInput = z.object({
  view: z.enum(["open", "won", "lost", "all"]).default("open"),
  stageId: z.uuid().optional(),
  ownerId: z.uuid().optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

export type LeadExportLabels = {
  name: string;
  phone: string;
  stage: string;
  source: string;
  owner: string;
  budgetMin: string;
  budgetMax: string;
  bhk: string;
  localities: string;
  created: string;
  yes: string;
  no: string;
  sources: Record<string, string>;
};

/**
 * Leads the user can see, as CSV rows. Phones go through the same serialiser as the screens:
 * masked unless the user holds contact.phone.reveal. Emails, PAN and Aadhaar are never exported.
 */
export async function leadExportRows(
  tx: Tx,
  ctx: TenantContext,
  input: z.output<typeof leadExportInput>,
  labels: LeadExportLabels,
) {
  const where: (SQL | undefined)[] = [leadVisible(ctx)];
  if (input.view !== "all") where.push(eq(pipelineStages.category, input.view));
  if (input.stageId) where.push(eq(leads.stageId, input.stageId));
  if (input.ownerId) where.push(eq(leads.ownerId, input.ownerId));
  if (input.source) where.push(eq(leads.source, input.source));
  if (input.from) where.push(gte(leads.createdAt, new Date(`${input.from}T00:00:00+05:30`)));
  if (input.to)
    where.push(
      lt(leads.createdAt, new Date(new Date(`${input.to}T00:00:00+05:30`).getTime() + 86_400_000)),
    );
  const rows = await tx
    .select({
      name: contacts.name,
      phoneEnc: contacts.phoneEnc,
      anonymizedAt: contacts.anonymizedAt,
      stage: pipelineStages.name,
      source: leads.source,
      owner: users.name,
      min: leads.budgetMinPaise,
      max: leads.budgetMaxPaise,
      bhk: leads.bhk,
      localities: leads.localities,
      createdAt: leads.createdAt,
      custom: leads.custom,
    })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .innerJoin(pipelineStages, eq(pipelineStages.id, leads.stageId))
    .leftJoin(users, eq(users.id, leads.ownerId))
    .where(and(...where, isNull(leads.deletedAt)))
    .orderBy(desc(leads.createdAt), asc(contacts.name))
    .limit(MAX_EXPORT_ROWS + 1);
  const truncated = rows.length > MAX_EXPORT_ROWS;
  const defs = await activeDefs(tx, "lead");
  const header = csvRow([
    labels.name,
    labels.phone,
    labels.stage,
    labels.source,
    labels.owner,
    labels.budgetMin,
    labels.budgetMax,
    labels.bhk,
    labels.localities,
    labels.created,
    ...defs.map((d) => d.label),
  ]);
  const body = await mapSeq(rows.slice(0, MAX_EXPORT_ROWS), async (r) => {
    const phone = r.anonymizedAt
      ? null
      : phoneView(ctx, await decryptOptional(tx, ctx.tenantId, F.phone, r.phoneEnc));
    return csvRow([
      r.name,
      // Without the leading "+", so spreadsheets read it as text, not a formula.
      (phone?.display ?? "").replace(/^\+/, ""),
      r.stage,
      labels.sources[r.source] ?? r.source,
      r.owner ?? "",
      r.min !== null ? formatINRFull(r.min) : "",
      r.max !== null ? formatINRFull(r.max) : "",
      r.bhk.join(" / "),
      r.localities.join(", "),
      formatDate(r.createdAt),
      ...defs.map((d) =>
        d.type === "date" && typeof r.custom[d.key] === "string"
          ? formatDate(r.custom[d.key] as string)
          : typeof r.custom[d.key] === "boolean" || d.type === "file"
            ? r.custom[d.key]
              ? labels.yes
              : labels.no
            : customText(d, r.custom[d.key]),
      ),
    ]);
  });
  return { header, body, count: body.length, truncated };
}
