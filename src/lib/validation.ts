import { z } from "zod";

/**
 * Aadhaar numbers are 12 digits, first digit 2-9, often written 4-4-4. We never store them, so any
 * free-text field rejects values that look like one.
 */
const AADHAAR_LIKE = /(^|[^\d])[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}([^\d]|$)/;

export const containsAadhaar = (v: string) => AADHAAR_LIKE.test(v);

export const noAadhaar = z.string().refine((v) => !containsAadhaar(v), {
  message: "Please don't enter Aadhaar numbers here. Store only the last 4 digits where asked.",
});

export const freeText = (max = 2000) => z.string().trim().max(max).pipe(noAadhaar);

export const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
