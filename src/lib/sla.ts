/**
 * First-response SLA clock. The clock runs only inside the firm's workday in India time
 * (Asia/Kolkata, UTC+5:30, no daylight saving), so a lead that arrives at 11 pm is due shortly
 * after the next day starts, not at 11:15 pm.
 */
const IST_OFFSET_MIN = 330;
const DAY_MIN = 24 * 60;

export type Workday = { startMinute: number; endMinute: number };

/** Minutes since midnight IST, and the UTC epoch-ms of that IST midnight. */
function istParts(at: Date) {
  const istMs = at.getTime() + IST_OFFSET_MIN * 60_000;
  const midnightIst = Math.floor(istMs / (DAY_MIN * 60_000)) * DAY_MIN * 60_000;
  return {
    minute: (istMs - midnightIst) / 60_000,
    midnightUtcMs: midnightIst - IST_OFFSET_MIN * 60_000,
  };
}

/** When a response is due: `minutes` working minutes after `from`. */
export function slaDueAt(from: Date, minutes: number, day: Workday): Date {
  if (day.endMinute <= day.startMinute || day.endMinute - day.startMinute >= DAY_MIN)
    return new Date(from.getTime() + minutes * 60_000);
  let { minute, midnightUtcMs } = istParts(from);
  let left = minutes;
  for (let guard = 0; guard < 400; guard++) {
    if (minute < day.startMinute) minute = day.startMinute;
    if (minute >= day.endMinute) {
      midnightUtcMs += DAY_MIN * 60_000;
      minute = day.startMinute;
    }
    const room = day.endMinute - minute;
    if (left <= room) return new Date(midnightUtcMs + (minute + left) * 60_000);
    left -= room;
    minute = day.endMinute;
  }
  return new Date(from.getTime() + minutes * 60_000);
}

/** Whole minutes from `now` until `due` (negative when overdue). */
export function minutesUntil(due: Date, now: Date): number {
  const diff = (due.getTime() - now.getTime()) / 60_000;
  return diff >= 0 ? Math.ceil(diff) : -Math.ceil(-diff);
}

export const minuteToHHMM = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export function hhmmToMinute(v: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
