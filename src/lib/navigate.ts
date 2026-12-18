"use client";

/**
 * Full page navigation. Use after sign-in, 2FA, sign-out or switching firm: it drops the client
 * router cache, so nothing rendered for the previous session or firm survives the change.
 */
export function hardNavigate(path: string) {
  window.location.assign(path);
}
