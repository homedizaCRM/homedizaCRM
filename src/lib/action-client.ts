"use client";
import type { ActionResult } from "@/server/ops/errors";

/** Field errors from an action result, keyed by input path. */
export function fieldError(
  res: ActionResult<unknown> | null | undefined,
  key: string,
): string | undefined {
  if (!res || res.ok) return undefined;
  return res.error.fieldErrors?.[key]?.[0];
}
