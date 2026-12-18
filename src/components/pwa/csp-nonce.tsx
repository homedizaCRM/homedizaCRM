"use client";
import { setNonce } from "get-nonce";

/**
 * Hands the per-request CSP nonce to libraries that inject <style> tags at runtime (Radix scroll
 * lock via react-style-singleton), so the strict style-src policy does not block them.
 */
export function CspNonce({ nonce }: { nonce: string | null }) {
  if (nonce && typeof window !== "undefined") setNonce(nonce);
  return null;
}
