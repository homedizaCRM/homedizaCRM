/**
 * M20 buyer portal: constants shared by the server and the screens.
 *
 * A buyer gets a secret link to their booking. Before the page opens they prove it is them, in the
 * way their firm chose: the last 4 digits of their mobile, or a 6-digit code emailed to them.
 */

export const BUYER_CHECKS = ["phone_digits", "email_code"] as const;
export type BuyerCheck = (typeof BUYER_CHECKS)[number];

/** Wrong answers before the link locks, and for how long. */
export const MAX_FAILED_CHECKS = 5;
export const LOCK_MINUTES = 30;

/** An emailed code works this long; at most this many codes per link in the window. */
export const CODE_MINUTES = 10;
export const MAX_CODES_PER_WINDOW = 3;
export const CODE_WINDOW_MINUTES = 15;

/** How long a buyer stays signed in on one device. */
export const SESSION_HOURS = 12;

/** The cookie that holds a buyer's session (only sent to /b/...). */
export const BUYER_COOKIE = "hdz.buyer";
export const BUYER_COOKIE_PATH = "/b";

/** "ra****@gmail.com" */
export function maskEmailForBuyer(email: string): string {
  const [user = "", domain = ""] = email.split("@");
  return `${user.slice(0, 2)}${"*".repeat(Math.max(2, user.length - 2))}@${domain}`;
}
