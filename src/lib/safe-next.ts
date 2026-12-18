/** Only same-site relative paths, to avoid open redirects after sign-in. */
export function safeNext(next: string | undefined, fallback = "/today"): string {
  return next && /^\/(?!\/)[\w\-./?=&%]*$/.test(next) ? next : fallback;
}
