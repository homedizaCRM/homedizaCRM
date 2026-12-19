"use client";
import { setNonce } from "get-nonce";

/** The nonce of the document's own CSP header. Soft navigations and refreshes render new nonces
 * that this document's policy doesn't know, so only the first one is kept. */
let documentNonce: string | null = null;

/**
 * Hands the per-request CSP nonce to libraries that inject <style> tags at runtime (Radix scroll
 * lock via react-style-singleton), so the strict style-src policy does not block them.
 */
export function CspNonce({ nonce }: { nonce: string | null }) {
  if (nonce && typeof window !== "undefined" && documentNonce === null) {
    documentNonce = nonce;
    setNonce(nonce);
  }
  return null;
}
