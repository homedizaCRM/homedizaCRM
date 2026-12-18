import { getRequestConfig } from "next-intl/server";

export const LOCALES = ["en"] as const; // "hi" and "gu" are added by dropping messages/hi.json, gu.json
export const DEFAULT_LOCALE = "en";

export default getRequestConfig(async () => {
  const locale = DEFAULT_LOCALE;
  return {
    locale,
    timeZone: "Asia/Kolkata",
    messages: (await import(`../../messages/${locale}.json`)).default,
    formats: {
      dateTime: {
        short: { day: "numeric", month: "short", year: "numeric" },
        time: { hour: "numeric", minute: "2-digit" },
      },
    },
  };
});
