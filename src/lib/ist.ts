/** India Standard Time helpers (UTC+5:30, no daylight saving) for datetime-local inputs and days. */
const OFFSET_MS = 330 * 60_000;
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** "2026-12-19T15:30" read as IST → Date. null when malformed. */
export function parseIstLocal(v: string): Date | null {
  const m = LOCAL.exec(v);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number) as [number, number, number, number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi) - OFFSET_MS;
  const back = new Date(ms + OFFSET_MS);
  if (back.getUTCDate() !== d) return null;
  return new Date(ms);
}

/** Date → "2026-12-19T15:30" in IST, for a datetime-local input's value. */
export function toIstLocal(d: Date): string {
  return new Date(d.getTime() + OFFSET_MS).toISOString().slice(0, 16);
}

/** Start of the IST day containing `d`, plus `addDays`. */
export function istDayStart(d: Date, addDays = 0): Date {
  const local = new Date(d.getTime() + OFFSET_MS);
  return new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + addDays) -
      OFFSET_MS,
  );
}

/** "2026-12-19" for the IST day of `d`. */
export function istDateKey(d: Date): string {
  return new Date(d.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}
