/**
 * Phone helpers. India (+91) is the default country. Numbers are stored E.164 (`+919876543210`).
 */
const E164 = /^\+[1-9]\d{7,14}$/;

export function normalizePhone(input: string, defaultCountry = "91"): string | null {
  const trimmed = input.trim();
  const hasPlus = trimmed.startsWith("+");
  let digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  if (hasPlus) {
    const e = `+${digits}`;
    if (e.startsWith("+91") && !/^[1-9]\d{9}$/.test(e.slice(3))) return null;
    return E164.test(e) ? e : null;
  }
  if (digits.startsWith("00")) {
    const e = `+${digits.slice(2)}`;
    return E164.test(e) ? e : null;
  }
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (defaultCountry === "91") {
    // Mobiles start 6-9; landlines with STD code are also 10 digits.
    return /^\d{10}$/.test(digits) && !digits.startsWith("0") ? `+91${digits}` : null;
  }
  const e = `+${defaultCountry}${digits}`;
  return E164.test(e) ? e : null;
}

export const isE164 = (v: string) => E164.test(v);

/** National significant number for display: +919876543210 -> 98765 43210. */
export function formatPhone(e164: string): string {
  if (e164.startsWith("+91") && e164.length === 13) {
    const n = e164.slice(3);
    return `+91 ${n.slice(0, 5)} ${n.slice(5)}`;
  }
  return e164;
}

/** Mask for roles without phone access: +919876543221 -> 98XXXXXX21. */
export function maskPhone(e164: string): string {
  const national = e164.startsWith("+91") ? e164.slice(3) : e164.replace(/^\+/, "");
  if (national.length <= 4) return "X".repeat(national.length);
  return `${national.slice(0, 2)}${"X".repeat(national.length - 4)}${national.slice(-2)}`;
}

export function maskEmail(email: string): string {
  const [user = "", domain = ""] = email.split("@");
  const head = user.slice(0, 1);
  return `${head}${"•".repeat(Math.max(user.length - 1, 2))}@${domain}`;
}

export const normalizeEmail = (v: string) => v.trim().toLowerCase();
