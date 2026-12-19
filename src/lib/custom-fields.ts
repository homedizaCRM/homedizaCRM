/**
 * Custom fields (M8): definitions and value validation, shared by the server and the forms.
 * Values are stored in each row's `custom` jsonb keyed by the field key. Text values may not hold
 * Aadhaar numbers, phone numbers, emails or PAN: those belong in the encrypted contact fields.
 */
import { z } from "zod";
import { containsAadhaar } from "./validation";

export const CUSTOM_ENTITIES = ["lead", "contact", "project", "unit", "booking"] as const;
export type CustomEntity = (typeof CUSTOM_ENTITIES)[number];
export const CUSTOM_FIELD_TYPES = [
  "text",
  "number",
  "date",
  "select",
  "multiselect",
  "boolean",
  "file",
] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export type CustomFieldDef = {
  key: string;
  label: string;
  type: CustomFieldType;
  options: string[];
  required: boolean;
};
export type CustomValue = string | number | boolean | string[];
export type CustomValues = Record<string, CustomValue>;

export const MAX_CUSTOM_FIELDS = 30;
export const CUSTOM_KEY = /^[a-z][a-z0-9_]{1,39}$/;

/** "Preferred floor" -> "preferred_floor". */
export function keyFromLabel(label: string): string {
  const k = label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return /^[a-z]/.test(k) ? k : `f_${k}`.slice(0, 40);
}

const PHONE_LIKE = /(^|[^\d])(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}([^\d]|$)/;
const EMAIL_LIKE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PAN_LIKE = /(^|[^A-Za-z0-9])[A-Za-z]{5}\d{4}[A-Za-z]([^A-Za-z0-9]|$)/;

/** Why a free-text custom value is refused, or null. */
export function sensitiveTextReason(v: string): string | null {
  if (containsAadhaar(v)) return "Please don't enter Aadhaar numbers here.";
  if (PHONE_LIKE.test(v) || EMAIL_LIKE.test(v))
    return "Phone numbers and emails go in the contact's own fields, where they are encrypted.";
  if (PAN_LIKE.test(v)) return "PAN goes in the contact's own field, where it is encrypted.";
  return null;
}

const isEmpty = (v: unknown) =>
  v === undefined ||
  v === null ||
  (typeof v === "string" && v.trim() === "") ||
  (Array.isArray(v) && v.length === 0);

/** Validate one field's raw value; returns the stored form, undefined for empty, or an error. */
export function parseCustomValue(
  def: CustomFieldDef,
  raw: unknown,
): { ok: true; value: CustomValue | undefined } | { ok: false; message: string } {
  if (isEmpty(raw) && !(def.type === "boolean" && raw === false)) {
    return def.required
      ? { ok: false, message: `${def.label} is required.` }
      : { ok: true, value: undefined };
  }
  switch (def.type) {
    case "text": {
      if (typeof raw !== "string") return { ok: false, message: "Enter text." };
      const v = raw.trim();
      if (v.length > 500) return { ok: false, message: "Keep it under 500 characters." };
      const why = sensitiveTextReason(v);
      return why ? { ok: false, message: why } : { ok: true, value: v };
    }
    case "number": {
      const n = typeof raw === "number" ? raw : Number(String(raw).replace(/,/g, "").trim() || "x");
      if (!Number.isFinite(n) || Math.abs(n) > 1e12)
        return { ok: false, message: "Enter a number." };
      return { ok: true, value: n };
    }
    case "date": {
      const r = z.iso.date().safeParse(raw);
      return r.success ? { ok: true, value: r.data } : { ok: false, message: "Pick a date." };
    }
    case "select":
      return typeof raw === "string" && def.options.includes(raw)
        ? { ok: true, value: raw }
        : { ok: false, message: "Pick one of the options." };
    case "multiselect": {
      if (
        !Array.isArray(raw) ||
        !raw.every((x) => typeof x === "string" && def.options.includes(x))
      )
        return { ok: false, message: "Pick from the options." };
      return { ok: true, value: [...new Set(raw as string[])] };
    }
    case "boolean":
      if (typeof raw === "boolean") return { ok: true, value: raw };
      if (raw === "true" || raw === "false") return { ok: true, value: raw === "true" };
      return { ok: false, message: "Choose yes or no." };
    case "file":
      // The stored value is the id of an uploaded attachment; only the upload sets it.
      return typeof raw === "string" && z.uuid().safeParse(raw).success
        ? { ok: true, value: raw }
        : { ok: false, message: "Upload a file." };
  }
}

/**
 * Validate submitted values against the active definitions and merge them into what is stored.
 * Keys of archived fields keep their stored values; unknown keys are dropped.
 */
export function mergeCustomValues(
  defs: readonly CustomFieldDef[],
  stored: Record<string, unknown>,
  input: Record<string, unknown>,
): { ok: true; values: CustomValues } | { ok: false; errors: Record<string, string[]> } {
  const errors: Record<string, string[]> = {};
  const active = new Set(defs.map((d) => d.key));
  const next: CustomValues = {};
  for (const [k, v] of Object.entries(stored))
    if (!active.has(k) && CUSTOM_KEY.test(k) && v !== null && v !== undefined)
      next[k] = v as CustomValue;
  for (const d of defs) {
    // File values change only through the upload and remove actions, never through this form.
    const r = parseCustomValue(d, d.type === "file" ? stored[d.key] : input[d.key]);
    if (!r.ok) errors[`custom.${d.key}`] = [r.message];
    else if (r.value !== undefined) next[d.key] = r.value;
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, values: next };
}

/** Plain-text display of a stored value (dates as ISO; the UI formats them). */
export function customText(def: Pick<CustomFieldDef, "type">, v: unknown): string {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.join(", ");
  if (def.type === "number" && typeof v === "number") return v.toLocaleString("en-IN");
  return String(v);
}
