/** M29 WhatsApp inbox: shared rules for the server and the screens. */

export const MESSAGE_DIRECTIONS = ["out", "in"] as const;
export type MessageDirection = (typeof MESSAGE_DIRECTIONS)[number];

/** template: an approved template; text: a free reply inside the 24-hour window; media: a buyer's photo, file, voice note… */
export const MESSAGE_KINDS = ["template", "text", "media"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

/** What a buyer's media message was. Only the type is kept, never the file. */
export const MEDIA_TYPES = [
  "image",
  "document",
  "audio",
  "video",
  "sticker",
  "location",
  "contacts",
  "other",
] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

/** WhatsApp allows free replies for 24 hours after the buyer's last message; after that only templates. */
export const REPLY_WINDOW_HOURS = 24;
export const REPLY_MAX = 1000;
/** Longest buyer text kept (WhatsApp allows 4096). */
export const INBOUND_MAX = 4096;
export const PREVIEW_MAX = 90;

export const INBOX_FILTERS = ["mine", "unassigned", "all", "done"] as const;
export type InboxFilter = (typeof INBOX_FILTERS)[number];

/** The list tab from a URL parameter; "mine" by default. */
export function pickFilter(v: string | string[] | undefined): InboxFilter {
  return typeof v === "string" && (INBOX_FILTERS as readonly string[]).includes(v)
    ? (v as InboxFilter)
    : "mine";
}

export function windowEndsAt(lastInboundAt: Date | null): Date | null {
  return lastInboundAt ? new Date(lastInboundAt.getTime() + REPLY_WINDOW_HOURS * 3600_000) : null;
}

export function windowOpen(lastInboundAt: Date | null, now = new Date()) {
  const end = windowEndsAt(lastInboundAt);
  return !!end && end.getTime() > now.getTime();
}

/** One line for the list: whitespace folded, cut at PREVIEW_MAX. */
export function previewOf(text: string) {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > PREVIEW_MAX ? `${one.slice(0, PREVIEW_MAX - 1)}…` : one;
}
