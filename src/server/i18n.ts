import "server-only";
import { createTranslator } from "next-intl";
import messages from "../../messages/en.json";

/**
 * A translator for server code that runs outside a React render (route handlers that build files,
 * jobs, tests). Same messages as the screens; one locale today.
 */
export function serverT(): (key: string, values?: Record<string, string | number>) => string {
  const t = createTranslator({ locale: "en", messages, timeZone: "Asia/Kolkata" });
  return (key, values) =>
    (t as unknown as (k: string, v?: Record<string, string | number>) => string)(key, values);
}
