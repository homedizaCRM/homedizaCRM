/** M44 calling queue: pure rules shared by the server and the screen. */
import { istDayStart, toIstLocal } from "./ist";

/** Why a lead is in the queue, in the order they are worked. */
export const QUEUE_BUCKETS = ["callback", "new", "retry", "quiet"] as const;
export type QueueBucket = (typeof QUEUE_BUCKETS)[number];

export const SKIP_REASONS = ["later", "tomorrow"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export const CALLBACK_PRESETS = ["hour", "evening", "tomorrow"] as const;
export type CallbackPreset = (typeof CALLBACK_PRESETS)[number];

const HOUR = 3_600_000;

/** "later" = in 3 hours; "tomorrow" = 10 am IST the next day. */
export function skipUntil(now: Date, reason: SkipReason): Date {
  return reason === "later"
    ? new Date(now.getTime() + 3 * HOUR)
    : new Date(istDayStart(now, 1).getTime() + 10 * HOUR);
}

/**
 * Call-back times: in an hour; this evening at 6 pm IST (tomorrow's evening once it is past 5 pm);
 * tomorrow at 11 am IST. Returned as an IST "YYYY-MM-DDTHH:mm" for the task's due time.
 */
export function callbackAt(now: Date, preset: CallbackPreset): string {
  if (preset === "hour") {
    const d = new Date(now.getTime() + HOUR);
    d.setUTCSeconds(0, 0);
    return toIstLocal(d);
  }
  if (preset === "tomorrow") return toIstLocal(new Date(istDayStart(now, 1).getTime() + 11 * HOUR));
  const today6 = new Date(istDayStart(now).getTime() + 18 * HOUR);
  return toIstLocal(
    now.getTime() < today6.getTime() - HOUR ? today6 : new Date(today6.getTime() + 24 * HOUR),
  );
}
