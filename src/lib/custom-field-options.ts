/** Custom fields (M8): kinds and display, free of zod so screens can import them cheaply. */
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

/** Plain-text display of a stored value (dates as ISO; the UI formats them). */
export function customText(def: Pick<CustomFieldDef, "type">, v: unknown): string {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.join(", ");
  if (def.type === "number" && typeof v === "number") return v.toLocaleString("en-IN");
  return String(v);
}
