import "server-only";
import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import Papa from "papaparse";
import { readSheet } from "read-excel-file/node";
import { z } from "zod";
import { record, type AuditActor } from "@/server/audit";
import type { TenantContext } from "@/server/context";
import { decryptField, encryptField } from "@/server/crypto";
import { withTenant, type Tx } from "@/server/db/client";
import {
  contacts,
  leadImportRows,
  leadImports,
  leads,
  notes,
  type ImportCounts,
  type ImportDefaults,
  type ImportMapping,
} from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { mapSeq } from "@/lib/async";
import {
  IMPORT_FIELDS,
  LEAD_SOURCES,
  MAX_IMPORT_ROWS,
  PROPERTY_TYPES,
  type ImportField,
  type LeadSource,
} from "@/lib/lead-options";
import { maskPhone } from "@/lib/phone";
import { uuidv7 } from "@/lib/uuid";
import { containsAadhaar } from "@/lib/validation";
import {
  addActivity,
  contactFields,
  contactHashes,
  ensureDefaultPipeline,
  F,
  insertContact,
  recordConsents,
  requirementFields,
  stageOf,
} from "./leads";

// ---- Parsing --------------------------------------------------------------------------------------

export type ParsedSheet = { headers: string[]; rows: string[][] };

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "number")
    return Number.isInteger(v) ? v.toFixed(0) : String(v).replace(/e\+?\d+$/i, "");
  return String(v).trim().slice(0, 500);
}

const isXlsx = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/** CSV or XLSX (first sheet). The first non-empty row is the header row. */
export async function parseSpreadsheet(bytes: Uint8Array): Promise<ParsedSheet> {
  let table: string[][];
  if (isXlsx(bytes)) {
    try {
      const data = await readSheet(Buffer.from(bytes));
      table = data.map((r) => r.map(cellText));
    } catch {
      throw new ValidationError("We couldn't read this Excel file.", {
        file: ["We couldn't read this Excel file."],
      });
    }
  } else {
    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes).replace(/^\uFEFF/, "");
    if (/[\u0000-\u0008]/.test(text.slice(0, 2000)))
      throw new ValidationError("Upload a CSV or Excel (.xlsx) file.", {
        file: ["Upload a CSV or Excel (.xlsx) file."],
      });
    const res = Papa.parse<string[]>(text, { skipEmptyLines: "greedy" });
    table = res.data.map((r) => r.map(cellText));
  }
  table = table.filter((r) => r.some((c) => c !== ""));
  const [head, ...rows] = table;
  if (!head || rows.length === 0)
    throw new ValidationError("The file has no rows under the header.", {
      file: ["The file has no rows under the header."],
    });
  if (rows.length > MAX_IMPORT_ROWS)
    throw new ValidationError(`Up to ${MAX_IMPORT_ROWS} rows per file.`, {
      file: [`Up to ${MAX_IMPORT_ROWS} rows per file.`],
    });
  const width = Math.min(Math.max(head.length, ...rows.map((r) => r.length)), 40);
  const headers = Array.from({ length: width }, (_, i) =>
    (head[i] || `Column ${i + 1}`).slice(0, 80),
  );
  if (headers.some((h) => containsAadhaar(h)))
    throw new ValidationError("Remove Aadhaar numbers from the file.", {
      file: ["Remove Aadhaar numbers from the file."],
    });
  return { headers, rows: rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? "")) };
}

const GUESS: [ImportField, RegExp][] = [
  ["altPhone", /(alt|alternate|second|other|whatsapp).*(phone|mobile|number|no)/i],
  ["phone", /(phone|mobile|contact\s*no|cell|number)/i],
  ["email", /e-?mail/i],
  ["name", /(^name$|full\s*name|customer|client|buyer|lead\s*name|^name\b)/i],
  ["budgetMin", /(min|from).*budget|budget.*(min|from)/i],
  ["budgetMax", /(max|to).*budget|budget.*(max|to)|^budget$/i],
  ["bhk", /bhk|bedroom|config/i],
  ["propertyType", /property\s*type|^type$/i],
  ["localities", /locality|location|area|localities/i],
  ["subSource", /campaign|sub.?source|portal/i],
  ["source", /^source$|lead\s*source/i],
  ["tags", /tags?/i],
  ["note", /note|remark|comment|requirement/i],
];

/** Best guess of which column holds which field, from header names. */
export function guessMapping(headers: string[]): ImportMapping {
  const m: ImportMapping = {};
  const used = new Set<number>();
  for (const [field, re] of GUESS) {
    const i = headers.findIndex((h, idx) => !used.has(idx) && re.test(h));
    if (i >= 0 && m[field] === undefined) {
      m[field] = i;
      used.add(i);
    }
  }
  return m;
}

// ---- Row validation -------------------------------------------------------------------------------

/** Error keys shown on the preview (messages/en.json import.errors.*). Never cell contents. */
export type RowError =
  "name" | "noContact" | "phone" | "email" | "aadhaar" | "budget" | "invalid" | "inFile";

const listOf = (v: string) =>
  v
    .split(/[,;|/]/)
    .map((x) => x.trim())
    .filter(Boolean);

function sourceOf(v: string, fallback: LeadSource): LeadSource {
  const k = v
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if ((LEAD_SOURCES as readonly string[]).includes(k)) return k as LeadSource;
  if (/99acres|magicbricks|housing|nobroker|portal/.test(k)) return "portal";
  if (/facebook|instagram|meta|social/.test(k)) return "social";
  if (/walk/.test(k)) return "walk_in";
  if (/refer/.test(k)) return "referral";
  if (/web|site|google/.test(k)) return "website";
  return fallback;
}

export type NormalisedRow =
  | {
      ok: true;
      contact: z.output<typeof contactFields>;
      lead: z.output<typeof requirementFields>;
      note: string | null;
    }
  | { ok: false; error: RowError };

export function normaliseRow(
  cells: string[],
  mapping: ImportMapping,
  fallbackSource: LeadSource,
): NormalisedRow {
  const get = (f: ImportField) => {
    const i = mapping[f];
    return i === undefined ? "" : (cells[i] ?? "").trim();
  };
  if (cells.some((c) => containsAadhaar(c) && !/^\+?\d[\d\s-]{9,14}$/.test(c.trim())))
    return { ok: false, error: "aadhaar" };
  const c = contactFields.safeParse({
    name: get("name"),
    phone: get("phone") || null,
    altPhone: get("altPhone") || null,
    email: get("email") || null,
  });
  if (!c.success) {
    const path = c.error.issues[0]?.path[0];
    const msg = c.error.issues[0]?.message ?? "";
    if (/aadhaar/i.test(msg)) return { ok: false, error: "aadhaar" };
    if (path === "name") return { ok: false, error: "name" };
    if (path === "phone" || path === "altPhone") return { ok: false, error: "phone" };
    if (path === "email") return { ok: false, error: "email" };
    return { ok: false, error: "invalid" };
  }
  if (!c.data.phone && !c.data.email) return { ok: false, error: "noContact" };
  const bhk = [...get("bhk").matchAll(/\d+/g)]
    .map((m) => Number(m[0]))
    .filter((n) => n >= 1 && n <= 5);
  const types = listOf(get("propertyType"))
    .map((t) => t.toLowerCase().replace(/[\s-]+/g, "_"))
    .map((t) => (t === "flat" ? "apartment" : t))
    .filter((t): t is (typeof PROPERTY_TYPES)[number] =>
      (PROPERTY_TYPES as readonly string[]).includes(t),
    );
  const l = requirementFields.safeParse({
    source: get("source") ? sourceOf(get("source"), fallbackSource) : fallbackSource,
    subSource: get("subSource").slice(0, 80) || null,
    budgetMin: get("budgetMin") || null,
    budgetMax: get("budgetMax") || null,
    bhk: [...new Set(bhk)],
    propertyTypes: [...new Set(types)],
    localities: listOf(get("localities"))
      .map((x) => x.slice(0, 60))
      .slice(0, 10),
    tags: listOf(get("tags"))
      .map((x) => x.toLowerCase().slice(0, 30))
      .filter((x) => /^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(x))
      .slice(0, 15),
  });
  if (!l.success) {
    const path = String(l.error.issues[0]?.path[0] ?? "");
    return { ok: false, error: path.startsWith("budget") ? "budget" : "invalid" };
  }
  if (l.data.budgetMin && l.data.budgetMax && l.data.budgetMin > l.data.budgetMax)
    return { ok: false, error: "budget" };
  return { ok: true, contact: c.data, lead: l.data, note: get("note").slice(0, 2000) || null };
}

// ---- Upload -------------------------------------------------------------------------------------------

export async function createImport(
  tx: Tx,
  ctx: TenantContext,
  actor: AuditActor,
  fileName: string,
  sheet: ParsedSheet,
) {
  const id = uuidv7();
  await tx.insert(leadImports).values({
    id,
    tenantId: ctx.tenantId,
    createdBy: ctx.userId,
    fileName: fileName.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 120),
    headers: sheet.headers,
    mapping: guessMapping(sheet.headers),
    totalRows: sheet.rows.length,
  });
  const rows = await mapSeq(sheet.rows, async (cells, i) => ({
    id: uuidv7(),
    tenantId: ctx.tenantId,
    importId: id,
    rowNumber: i + 2,
    dataEnc: await encryptField(tx, ctx.tenantId, F.importRow, JSON.stringify(cells)),
  }));
  for (let i = 0; i < rows.length; i += 500)
    await tx.insert(leadImportRows).values(rows.slice(i, i + 500));
  await record(tx, actor, {
    action: "lead.import_upload",
    entityType: "lead_import",
    entityId: id,
    after: { rows: sheet.rows.length, columns: sheet.headers.length },
  });
  return { id };
}

async function rowCells(tx: Tx, tenantId: string, enc: string): Promise<string[]> {
  const parsed: unknown = JSON.parse(await decryptField(tx, tenantId, F.importRow, enc));
  return Array.isArray(parsed) ? parsed.map((c) => String(c ?? "")) : [];
}

export async function getImport(tx: Tx, importId: string) {
  const imp = (await tx.select().from(leadImports).where(eq(leadImports.id, importId)).limit(1))[0];
  if (!imp) throw new NotFoundError();
  return imp;
}

/** First rows of the file for the mapping screen. Phone-like cells are masked unless revealed. */
export async function sampleRows(tx: Tx, tenantId: string, importId: string, reveal: boolean) {
  const rows = await tx
    .select({ dataEnc: leadImportRows.dataEnc })
    .from(leadImportRows)
    .where(eq(leadImportRows.importId, importId))
    .orderBy(asc(leadImportRows.rowNumber))
    .limit(5);
  return mapSeq(rows, async (r) =>
    (await rowCells(tx, tenantId, r.dataEnc)).map((c) =>
      !reveal && /^\+?[\d\s-]{10,16}$/.test(c.trim()) ? maskPhone(c.replace(/[^\d+]/g, "")) : c,
    ),
  );
}

// ---- Preview (validate + dedupe) --------------------------------------------------------------------

export const mappingInput = z
  .object(
    Object.fromEntries(
      IMPORT_FIELDS.map((f) => [f, z.number().int().min(0).max(39).optional()]),
    ) as Record<ImportField, z.ZodOptional<z.ZodNumber>>,
  )
  .refine((m) => m.name !== undefined, { message: "Map the name column.", path: ["name"] })
  .refine((m) => m.phone !== undefined || m.email !== undefined, {
    message: "Map a phone or email column.",
    path: ["phone"],
  });

export async function previewImport(
  tx: Tx,
  ctx: TenantContext,
  importId: string,
  mapping: ImportMapping,
  defaults: ImportDefaults,
) {
  const imp = await getImport(tx, importId);
  if (!["uploaded", "previewed"].includes(imp.status))
    throw new ValidationError("This import has already started.");
  const rows = await tx
    .select({ id: leadImportRows.id, dataEnc: leadImportRows.dataEnc })
    .from(leadImportRows)
    .where(eq(leadImportRows.importId, imp.id))
    .orderBy(asc(leadImportRows.rowNumber));

  type R = {
    id: string;
    status: "new" | "duplicate" | "invalid";
    error: RowError | null;
    phoneHash: string | null;
    emailHash: string | null;
    hashes: string[];
    matchContactId: string | null;
  };
  const out: R[] = await mapSeq(rows, async (r) => {
    const n = normaliseRow(await rowCells(tx, ctx.tenantId, r.dataEnc), mapping, defaults.source);
    if (!n.ok)
      return {
        id: r.id,
        status: "invalid",
        error: n.error,
        phoneHash: null,
        emailHash: null,
        hashes: [],
        matchContactId: null,
      };
    const h = contactHashes(ctx.tenantId, n.contact);
    return {
      id: r.id,
      status: "new",
      error: null,
      phoneHash: h.phoneHashes[0] ?? null,
      emailHash: h.emailHash,
      hashes: [...h.phoneHashes, ...(h.emailHash ? [h.emailHash] : [])],
      matchContactId: null,
    };
  });

  // Firm-wide duplicates, in batches.
  const allPhone = [...new Set(out.flatMap((r) => r.hashes))];
  const existing = new Map<string, string>();
  for (let i = 0; i < allPhone.length; i += 1000) {
    const batch = allPhone.slice(i, i + 1000);
    const found = await tx
      .select({
        id: contacts.id,
        phoneHash: contacts.phoneHash,
        altPhoneHash: contacts.altPhoneHash,
        emailHash: contacts.emailHash,
      })
      .from(contacts)
      .where(
        and(
          isNull(contacts.anonymizedAt),
          or(
            inArray(contacts.phoneHash, batch),
            inArray(contacts.altPhoneHash, batch),
            inArray(contacts.emailHash, batch),
          ),
        ),
      );
    for (const c of found)
      for (const h of [c.phoneHash, c.altPhoneHash, c.emailHash])
        if (h && !existing.has(h)) existing.set(h, c.id);
  }
  const seen = new Set<string>();
  for (const r of out) {
    if (r.status !== "new") continue;
    const match = r.hashes.map((h) => existing.get(h)).find(Boolean);
    if (match) {
      r.status = "duplicate";
      r.matchContactId = match;
    } else if (r.hashes.some((h) => seen.has(h))) {
      r.status = "invalid";
      r.error = "inFile";
    }
    r.hashes.forEach((h) => seen.add(h));
  }

  // Write statuses back in a few statements.
  for (const status of ["new", "duplicate", "invalid"] as const) {
    const group = out.filter((r) => r.status === status);
    for (let i = 0; i < group.length; i += 500) {
      const g = group.slice(i, i + 500);
      await tx.execute(sql`
        UPDATE lead_import_rows AS t SET
          status = ${status}::import_row_status,
          error = v.error,
          phone_hash = v.phone_hash,
          email_hash = v.email_hash,
          match_contact_id = v.match::uuid
        FROM (VALUES ${sql.join(
          g.map(
            (r) =>
              sql`(${r.id}::uuid, ${r.error}, ${r.phoneHash}, ${r.emailHash}, ${r.matchContactId})`,
          ),
          sql`, `,
        )}) AS v(id, error, phone_hash, email_hash, match)
        WHERE t.id = v.id
      `);
    }
  }
  const counts: ImportCounts = {
    new: out.filter((r) => r.status === "new").length,
    duplicate: out.filter((r) => r.status === "duplicate").length,
    invalid: out.filter((r) => r.status === "invalid").length,
  };
  await tx
    .update(leadImports)
    .set({ status: "previewed", mapping, defaults, counts })
    .where(eq(leadImports.id, imp.id));
  return counts;
}

/** Preview list for the screen: row number, name, masked phone, status, error key. */
export async function previewRows(
  tx: Tx,
  tenantId: string,
  importId: string,
  mapping: ImportMapping,
  limit = 100,
) {
  const rows = await tx
    .select()
    .from(leadImportRows)
    .where(eq(leadImportRows.importId, importId))
    .orderBy(
      sql`CASE ${leadImportRows.status} WHEN 'invalid' THEN 0 WHEN 'duplicate' THEN 1 WHEN 'failed' THEN 2 ELSE 3 END`,
      asc(leadImportRows.rowNumber),
    )
    .limit(limit);
  return mapSeq(rows, async (r) => {
    const cells = await rowCells(tx, tenantId, r.dataEnc);
    const name = mapping.name !== undefined ? (cells[mapping.name] ?? "").slice(0, 80) : "";
    const rawPhone = mapping.phone !== undefined ? (cells[mapping.phone] ?? "") : "";
    const digits = rawPhone.replace(/[^\d+]/g, "");
    return {
      rowNumber: r.rowNumber,
      name,
      phone: digits.length >= 6 ? maskPhone(digits) : "",
      status: r.status,
      error: r.error as RowError | null,
      leadId: r.leadId,
    };
  });
}

// ---- Run (pg-boss job, or inline on hosts without a worker) --------------------------------------

const STALE_MS = 10 * 60_000;
const CHUNK = 100;

/** Mark a previewed import as queued. The job (or inline runner) does the work. */
export async function queueImport(tx: Tx, importId: string) {
  const imp = await getImport(tx, importId);
  const stale =
    (imp.status === "running" || imp.status === "queued") &&
    imp.updatedAt.getTime() < Date.now() - STALE_MS;
  if (imp.status !== "previewed" && !stale)
    throw new ValidationError("Check the preview before importing.");
  await tx.update(leadImports).set({ status: "queued" }).where(eq(leadImports.id, imp.id));
  return imp;
}

/**
 * Process a queued import. Safe to call twice: it claims the import first and only touches rows
 * still waiting. Each chunk commits on its own, so progress survives a timeout.
 */
export async function runImport(tenantId: string, importId: string) {
  const claimed = await withTenant({ tenantId }, async (tx) => {
    const r = await tx
      .update(leadImports)
      .set({ status: "running", startedAt: sql`coalesce(${leadImports.startedAt}, now())` })
      .where(
        and(
          eq(leadImports.id, importId),
          or(
            eq(leadImports.status, "queued"),
            and(
              eq(leadImports.status, "running"),
              lt(leadImports.updatedAt, new Date(Date.now() - STALE_MS)),
            ),
          ),
        ),
      )
      .returning();
    return r[0] ?? null;
  });
  if (!claimed || !claimed.defaults || !claimed.mapping) return { processed: 0, claimed: false };
  const defaults = claimed.defaults;
  const mapping = claimed.mapping;
  const actor: AuditActor = {
    tenantId,
    userId: claimed.createdBy,
    kind: "user",
    requestId: `job:lead.import:${importId}`,
  };
  let processed = 0;
  try {
    const stage = await withTenant({ tenantId }, async (tx) => {
      const s = await stageOf(tx, defaults.stageId).catch(async () => {
        const p = await ensureDefaultPipeline(tx, tenantId);
        return p.stages[0]!;
      });
      // Duplicates the user chose to skip.
      if (defaults.duplicateMode === "skip")
        await tx
          .update(leadImportRows)
          .set({ status: "skipped" })
          .where(
            and(eq(leadImportRows.importId, importId), eq(leadImportRows.status, "duplicate")),
          );
      await tx
        .update(leadImportRows)
        .set({ status: "skipped" })
        .where(and(eq(leadImportRows.importId, importId), eq(leadImportRows.status, "invalid")));
      return s;
    });

    for (;;) {
      const n = await withTenant({ tenantId, userId: claimed.createdBy }, async (tx) => {
        const batch = await tx
          .select()
          .from(leadImportRows)
          .where(
            and(
              eq(leadImportRows.importId, importId),
              inArray(leadImportRows.status, ["new", "duplicate"]),
            ),
          )
          .orderBy(asc(leadImportRows.rowNumber))
          .limit(CHUNK);
        for (const row of batch) {
          const parsed = normaliseRow(
            await rowCells(tx, tenantId, row.dataEnc),
            mapping,
            defaults.source,
          );
          if (!parsed.ok) {
            await tx
              .update(leadImportRows)
              .set({ status: "failed", error: parsed.error })
              .where(eq(leadImportRows.id, row.id));
            continue;
          }
          let contactId = row.status === "duplicate" ? row.matchContactId : null;
          if (contactId) {
            const still = await tx
              .select({ id: contacts.id })
              .from(contacts)
              .where(and(eq(contacts.id, contactId), isNull(contacts.anonymizedAt)))
              .limit(1);
            if (!still[0]) contactId = null;
          }
          if (!contactId) {
            contactId = await insertContact(tx, tenantId, claimed.createdBy, parsed.contact);
            await record(tx, actor, {
              action: "contact.create",
              entityType: "contact",
              entityId: contactId,
              after: {
                name: parsed.contact.name,
                phone: parsed.contact.phone ? maskPhone(parsed.contact.phone) : null,
                importId,
              },
            });
          }
          // Imports must record consent (DPDP): the uploader confirmed it on the preview screen.
          await recordConsents(
            tx,
            tenantId,
            contactId,
            claimed.createdBy,
            { source: defaults.consentSource, purposes: defaults.consentPurposes },
            { importId, rowNumber: row.rowNumber, confirmedBy: claimed.createdBy },
          );
          const leadId = uuidv7();
          await tx.insert(leads).values({
            id: leadId,
            tenantId,
            contactId,
            pipelineId: stage.pipelineId,
            stageId: stage.id,
            ownerId: defaults.ownerId,
            createdBy: claimed.createdBy,
            source: parsed.lead.source,
            subSource: parsed.lead.subSource,
            budgetMinPaise: parsed.lead.budgetMin,
            budgetMaxPaise: parsed.lead.budgetMax,
            bhk: parsed.lead.bhk,
            propertyTypes: parsed.lead.propertyTypes,
            localities: parsed.lead.localities,
            tags: parsed.lead.tags,
            importId,
            closedAt: stage.category === "open" ? null : new Date(),
          });
          if (parsed.note)
            await tx.insert(notes).values({
              id: uuidv7(),
              tenantId,
              leadId,
              authorId: claimed.createdBy,
              body: parsed.note,
            });
          await addActivity(tx, tenantId, leadId, claimed.createdBy, "imported", {
            importId,
            rowNumber: row.rowNumber,
          });
          await record(tx, actor, {
            action: "lead.create",
            entityType: "lead",
            entityId: leadId,
            after: {
              contactId,
              source: parsed.lead.source,
              stageId: stage.id,
              ownerId: defaults.ownerId,
              importId,
            },
          });
          await tx
            .update(leadImportRows)
            .set({ status: "imported", leadId, matchContactId: contactId })
            .where(eq(leadImportRows.id, row.id));
        }
        await tx
          .update(leadImports)
          .set({ updatedAt: new Date() })
          .where(eq(leadImports.id, importId));
        return batch.length;
      });
      processed += n;
      if (n < CHUNK) break;
    }

    await withTenant({ tenantId }, async (tx) => {
      const counts = await countRows(tx, importId);
      await tx
        .update(leadImports)
        .set({ status: "done", counts, finishedAt: new Date() })
        .where(eq(leadImports.id, importId));
      await record(tx, actor, {
        action: "lead.import",
        entityType: "lead_import",
        entityId: importId,
        after: counts,
      });
    });
  } catch (e) {
    console.error("[lead.import] failed", e instanceof Error ? e.message : "unknown");
    await withTenant({ tenantId }, async (tx) => {
      const counts = await countRows(tx, importId);
      await tx
        .update(leadImports)
        .set({ status: "failed", counts, error: "processing", finishedAt: new Date() })
        .where(eq(leadImports.id, importId));
    });
  }
  return { processed, claimed: true };
}

/** Status of an import, for the worker to decide whether to retry a job it could not claim. */
export async function importStatus(tenantId: string, importId: string) {
  return withTenant({ tenantId }, async (tx) => {
    const r = await tx
      .select({ status: leadImports.status })
      .from(leadImports)
      .where(eq(leadImports.id, importId))
      .limit(1);
    return r[0]?.status ?? null;
  });
}

export async function countRows(tx: Tx, importId: string): Promise<ImportCounts> {
  const rows = await tx
    .select({ status: leadImportRows.status, n: sql<number>`count(*)::int` })
    .from(leadImportRows)
    .where(eq(leadImportRows.importId, importId))
    .groupBy(leadImportRows.status);
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}
