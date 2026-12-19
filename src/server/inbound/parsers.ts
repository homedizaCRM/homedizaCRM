/**
 * Pure parsers that turn what each channel sends into one shape. They only extract text; the
 * domain layer validates, normalises (E.164) and encrypts. Nothing here logs or throws payload text.
 */
import type { Portal } from "@/lib/lead-options";

export type ParsedLead = {
  name: string | null;
  phone: string | null;
  email: string | null;
  message: string | null;
  budget: string | null;
  localities: string[];
  projectHint: string | null;
  externalId: string | null;
  subSource: string | null;
  isTest: boolean;
  consent: { marketing: boolean; whatsapp: boolean };
  portal?: Portal;
};

const empty = (): ParsedLead => ({
  name: null,
  phone: null,
  email: null,
  message: null,
  budget: null,
  localities: [],
  projectHint: null,
  externalId: null,
  subSource: null,
  isTest: false,
  consent: { marketing: false, whatsapp: false },
});

const clean = (v: unknown, max = 500): string | null => {
  if (typeof v === "number" && Number.isFinite(v)) v = String(v);
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
};

const truthy = (v: unknown) =>
  v === true || (typeof v === "string" && ["on", "yes", "true", "1"].includes(v.toLowerCase()));

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function joinName(first: string | null, last: string | null) {
  return clean([first, last].filter(Boolean).join(" "));
}

/** Look up the first present key, case- and separator-insensitive. */
function pick(obj: Record<string, unknown>, keys: string[]): string | null {
  const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");
  const map = new Map(Object.entries(obj).map(([k, v]) => [norm(k), v]));
  for (const k of keys) {
    const v = clean(map.get(norm(k)));
    if (v) return v;
  }
  return null;
}

// ---- Google Ads lead form webhook ---------------------------------------------------------------

export function parseGoogle(body: unknown): { lead: ParsedLead; googleKey: string | null } {
  const lead = empty();
  if (!isRecord(body)) return { lead, googleKey: null };
  const cols = Array.isArray(body.user_column_data) ? body.user_column_data : [];
  const byId = new Map<string, string>();
  const extra: string[] = [];
  for (const c of cols) {
    if (!isRecord(c)) continue;
    const id = clean(c.column_id)?.toUpperCase() ?? "";
    const v = clean(c.string_value);
    if (!v) continue;
    if (id) byId.set(id, v);
    const label = clean(c.column_name);
    if (!["FULL_NAME", "FIRST_NAME", "LAST_NAME", "PHONE_NUMBER", "EMAIL"].includes(id) && label)
      extra.push(`${label}: ${v}`);
  }
  lead.name =
    byId.get("FULL_NAME") ??
    joinName(byId.get("FIRST_NAME") ?? null, byId.get("LAST_NAME") ?? null);
  lead.phone = byId.get("PHONE_NUMBER") ?? null;
  lead.email = byId.get("EMAIL") ?? null;
  const city = byId.get("CITY");
  if (city) lead.localities = [city];
  lead.message = extra.length ? extra.join("\n").slice(0, 2000) : null;
  lead.externalId = clean(body.lead_id, 200);
  lead.subSource = clean(body.campaign_id) ? `Campaign ${clean(body.campaign_id, 40)}` : null;
  lead.isTest = body.is_test === true;
  return { lead, googleKey: clean(body.google_key, 200) };
}

// ---- Meta lead ads ---------------------------------------------------------------------------------

export type MetaLeadRef = { leadgenId: string; pageId: string | null; formId: string | null };

/** The webhook only says a lead exists; the fields are fetched from the Graph API. */
export function parseMetaWebhook(body: unknown): MetaLeadRef[] {
  if (!isRecord(body) || !Array.isArray(body.entry)) return [];
  const out: MetaLeadRef[] = [];
  for (const entry of body.entry) {
    if (!isRecord(entry) || !Array.isArray(entry.changes)) continue;
    for (const ch of entry.changes) {
      if (!isRecord(ch) || ch.field !== "leadgen" || !isRecord(ch.value)) continue;
      const id = clean(ch.value.leadgen_id, 100);
      if (id)
        out.push({
          leadgenId: id,
          pageId: clean(ch.value.page_id, 100),
          formId: clean(ch.value.form_id, 100),
        });
    }
  }
  return out.slice(0, 100);
}

/** A lead as returned by GET /{leadgen-id}?fields=field_data,ad_name,form_id,is_organic. */
export function parseMetaLead(body: unknown): ParsedLead {
  const lead = empty();
  if (!isRecord(body)) return lead;
  const fields = new Map<string, string>();
  const extra: string[] = [];
  for (const f of Array.isArray(body.field_data) ? body.field_data : []) {
    if (!isRecord(f)) continue;
    const name = clean(f.name)?.toLowerCase() ?? "";
    const v = Array.isArray(f.values) ? clean(f.values.join(", ")) : null;
    if (!name || !v) continue;
    fields.set(name, v);
    if (!["full_name", "first_name", "last_name", "phone_number", "email", "city"].includes(name))
      extra.push(`${name.replace(/_/g, " ")}: ${v}`);
  }
  lead.name =
    fields.get("full_name") ??
    joinName(fields.get("first_name") ?? null, fields.get("last_name") ?? null);
  lead.phone = fields.get("phone_number") ?? null;
  lead.email = fields.get("email") ?? null;
  const city = fields.get("city");
  if (city) lead.localities = [city];
  lead.message = extra.length ? extra.join("\n").slice(0, 2000) : null;
  lead.externalId = clean(body.id, 100);
  lead.subSource = clean(body.ad_name, 120);
  return lead;
}

// ---- Hosted web form and HTML snippet ------------------------------------------------------------

/** `website` is a honeypot: people never see it, bots fill it. */
export function parseWebForm(f: Record<string, unknown>): { lead: ParsedLead; bot: boolean } {
  const lead = empty();
  lead.name = pick(f, ["name", "full_name"]);
  lead.phone = pick(f, ["phone", "mobile"]);
  lead.email = pick(f, ["email"]);
  lead.budget = pick(f, ["budget"]);
  lead.message = pick(f, ["message", "requirement"]);
  lead.localities = pick(f, ["locality"]) ? [pick(f, ["locality"])!] : [];
  lead.consent = { marketing: truthy(f.consent_marketing), whatsapp: truthy(f.consent_whatsapp) };
  return { lead, bot: Boolean(clean(f.website)) };
}

// ---- Generic JSON webhook (Zapier, Pabbly, portals with push APIs, own website) ------------------

export function parseWebhook(body: unknown): ParsedLead {
  const lead = empty();
  if (!isRecord(body)) return lead;
  const b = isRecord(body.lead) ? body.lead : isRecord(body.data) ? body.data : body;
  lead.name =
    pick(b, ["name", "full_name", "fullname", "customer_name", "contact_name"]) ??
    joinName(pick(b, ["first_name", "firstname"]), pick(b, ["last_name", "lastname"]));
  lead.phone = pick(b, [
    "phone",
    "mobile",
    "phone_number",
    "mobile_number",
    "contact",
    "contact_number",
    "msisdn",
  ]);
  lead.email = pick(b, ["email", "email_address", "emailid"]);
  lead.budget = pick(b, ["budget", "budget_max", "price"]);
  lead.message = pick(b, ["message", "comments", "comment", "requirement", "query", "remarks"]);
  const loc = pick(b, ["locality", "location", "area", "city"]);
  lead.localities = loc ? [loc] : [];
  lead.projectHint = pick(b, ["project", "project_name", "property"]);
  lead.externalId = pick(b, ["external_id", "lead_id", "id", "enquiry_id"]);
  lead.subSource = pick(b, ["sub_source", "campaign", "source"]);
  lead.isTest = truthy(b.test) || truthy(b.is_test);
  lead.consent = {
    marketing: truthy(b.consent_marketing),
    whatsapp: truthy(b.consent_whatsapp),
  };
  return lead;
}

// ---- Missed-call numbers (Exotel, Knowlarity and similar) ----------------------------------------

export function parseMissedCall(f: Record<string, unknown>): ParsedLead {
  const lead = empty();
  lead.phone = pick(f, ["CallFrom", "From", "caller_id", "caller", "msisdn", "customer_number"]);
  lead.externalId = pick(f, ["CallSid", "call_sid", "uuid", "call_id", "callid"]);
  const to = pick(f, ["CallTo", "To", "called_number", "did"]);
  lead.subSource = to ? `Number …${to.replace(/\D/g, "").slice(-4)}` : null;
  return lead;
}

// ---- Portal lead-notification emails ---------------------------------------------------------------

export type InboundEmail = {
  from: string | null;
  subject: string | null;
  text: string | null;
  messageId: string | null;
};

/** Accepts the JSON or form fields of common email-to-webhook services. */
export function readInboundEmail(f: Record<string, unknown>): InboundEmail {
  let text = pick(f, ["text", "body-plain", "stripped-text", "TextBody", "plain"]);
  // Keep line breaks: the labels below are line based.
  for (const k of ["text", "body-plain", "stripped-text", "TextBody", "plain"]) {
    if (typeof f[k] === "string") {
      text = String(f[k]).slice(0, 100_000);
      break;
    }
  }
  if (!text) {
    const html = ["html", "body-html", "HtmlBody"]
      .map((k) => f[k])
      .find((v) => typeof v === "string");
    if (typeof html === "string")
      text = html
        .slice(0, 200_000)
        .replace(/<(br|\/p|\/div|\/tr|\/li)[^>]*>/gi, "\n")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&");
  }
  return {
    from: pick(f, ["from", "sender", "From"]),
    subject: pick(f, ["subject", "Subject"]),
    text,
    messageId: pick(f, ["message_id", "Message-Id", "MessageID", "messageId"]),
  };
}

export function detectPortal(e: InboundEmail): Portal {
  const hay = `${e.from ?? ""} ${e.subject ?? ""}`.toLowerCase();
  if (hay.includes("99acres")) return "99acres";
  if (hay.includes("magicbricks")) return "magicbricks";
  if (hay.includes("housing.com") || /\bhousing\b/.test(hay)) return "housing";
  return "other";
}

const LABELS: Record<
  "name" | "phone" | "email" | "project" | "locality" | "budget" | "message",
  string[]
> = {
  name: ["name", "buyer name", "customer name", "contact person", "sender name", "client name"],
  phone: [
    "mobile",
    "mobile no",
    "mobile number",
    "phone",
    "phone number",
    "contact number",
    "contact no",
    "contact",
  ],
  email: ["email", "e-mail", "email id", "email address"],
  project: ["project", "project name", "property", "property name", "listing"],
  locality: ["locality", "location", "area"],
  budget: ["budget", "price range", "price"],
  message: ["message", "requirement", "query", "comments", "details"],
};

/** Portal emails differ in layout but share "Label: value" lines; we read those first. */
export function parsePortalEmail(e: InboundEmail): ParsedLead {
  const lead = empty();
  lead.portal = detectPortal(e);
  const lines = (e.text ?? "").split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim());
  const found: Partial<Record<keyof typeof LABELS, string>> = {};
  for (const line of lines) {
    const m = /^([A-Za-z][A-Za-z .\-/]{1,30}?)\s*[:\-–]\s*(.+)$/.exec(line);
    if (!m) continue;
    const label = m[1]!.toLowerCase().replace(/\s+/g, " ").trim();
    for (const [k, names] of Object.entries(LABELS) as [keyof typeof LABELS, string[]][]) {
      if (!found[k] && names.includes(label)) found[k] = clean(m[2], 1000) ?? undefined;
    }
  }
  const text = e.text ?? "";
  lead.name =
    found.name ??
    clean(
      /(?:response|enquiry|inquiry|interest|query) from ([A-Z][A-Za-z.' ]{1,60}?)(?:[,.\n]| for | on | regarding)/.exec(
        text,
      )?.[1],
    );
  lead.phone = found.phone ?? clean(/(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/.exec(text)?.[0]);
  lead.email =
    found.email ??
    clean(
      [...text.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)]
        .map((x) => x[0])
        .find((a) => !/99acres|magicbricks|housing\.com|noreply|no-reply/i.test(a)),
    );
  lead.projectHint = found.project ?? null;
  lead.localities = found.locality ? [found.locality] : [];
  lead.budget = found.budget ?? null;
  lead.message = found.message ?? null;
  lead.externalId = clean(e.messageId, 300);
  lead.subSource = {
    "99acres": "99acres",
    magicbricks: "MagicBricks",
    housing: "Housing.com",
    other: null,
  }[lead.portal];
  return lead;
}
