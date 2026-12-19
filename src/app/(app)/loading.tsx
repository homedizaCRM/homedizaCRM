import { getTranslations } from "next-intl/server";

/**
 * Shown the moment someone taps a link, while the server prepares the next screen. Links also
 * prefetch this shell, so navigation feels instant even on slow mobile networks.
 */
export default async function Loading() {
  const t = await getTranslations("common");
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-5">
      <span className="sr-only">{t("loading")}</span>
      <div className="space-y-2" aria-hidden>
        <div className="skeleton h-8 w-48 rounded-xl" />
        <div className="skeleton h-4 w-72 max-w-full rounded-xl" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-hidden>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="glass-inset space-y-3 rounded-[var(--radius-card)] p-5">
            <div className="skeleton h-5 w-2/3 rounded-xl" />
            <div className="skeleton h-4 w-1/2 rounded-xl" />
            <div className="skeleton h-4 w-5/6 rounded-xl" />
          </div>
        ))}
      </div>
    </div>
  );
}
