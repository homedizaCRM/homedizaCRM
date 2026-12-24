"use client";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import type { ActionResult } from "@/server/ops/errors";

/**
 * Run an action, show its error; on success the screen comes back refreshed with the response.
 * Kept in its own small file: dozens of screens use it, and importing it from the lead panels
 * pulled all of that code (and zod) into every page's download.
 */
export function useRun() {
  const te = useTranslations("errors");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<ActionResult<unknown> | null>(null);
  const run = (fn: () => Promise<ActionResult<unknown>>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setRes(r);
      setError(
        r.ok
          ? null
          : r.error.code === "validation" && r.error.message
            ? r.error.message
            : te(r.error.code),
      );
      // The action's response already carries the refreshed screen (defineAction revalidates).
      if (r.ok) after?.();
    });
  const fieldErr = (k: string) => (res && !res.ok ? res.error.fieldErrors?.[k]?.[0] : undefined);
  return { run, pending, error, fieldErr };
}
