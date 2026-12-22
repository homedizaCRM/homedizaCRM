import { Building2, Star } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { VisitRatingForm } from "@/components/public/visit-rating-form";
import { publicRatingQuery } from "@/server/queries/visit-rating";
import { formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Rate your visit",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** M31: the buyer's one-tap rating after a site visit. No sign-in; the link is the key. */
export default async function VisitRatingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations("visits.rate");
  const r = await publicRatingQuery.run({ token }).catch(() => null);
  const d = r && r.state !== "gone" ? r : null;
  return (
    <div className="app-backdrop min-h-dvh">
      <header className="glass-dark relative overflow-hidden px-4 pt-10 pb-28 text-white sm:px-8">
        <div
          aria-hidden
          className="bg-mint/15 pointer-events-none absolute -right-24 -bottom-24 size-96 rounded-full blur-3xl"
        />
        <div className="mx-auto max-w-xl">
          {d?.firm ? (
            <p className="text-mint flex items-center gap-2 text-[13px] font-medium tracking-widest uppercase">
              <Building2 className="size-4" aria-hidden /> {d.firm}
            </p>
          ) : null}
          <h1 className="mt-3 text-[30px] leading-tight font-semibold tracking-tight text-white sm:text-[36px]">
            {!d
              ? t("goneTitle")
              : d.buyerFirstName
                ? t("title", { name: d.buyerFirstName })
                : t("titleNoName")}
          </h1>
          {d ? (
            <p className="mt-1 text-[15px] text-white/80">
              {d.projectName && d.agentFirstName
                ? t("subtitle", { project: d.projectName, agent: d.agentFirstName })
                : t("subtitleShort")}
            </p>
          ) : null}
        </div>
      </header>
      <main className="mx-auto -mt-16 max-w-xl px-4 pb-12 sm:px-8">
        <section className="glass-shine space-y-4 rounded-[var(--radius-card)] p-5 sm:p-6">
          {!d ? (
            <p className="text-[15px]">{t("gone")}</p>
          ) : (
            <>
              <p className="text-ink-muted text-[13px]">
                {t("visitOn", { date: formatDate(d.visitAt) })}
              </p>
              {d.state === "done" ? (
                <p className="text-brand-900 inline-flex items-center gap-2 text-[15px] font-medium">
                  <Star className="size-5 fill-amber-400 text-amber-500" aria-hidden />
                  {t("already", { n: d.rating ?? 0 })}
                </p>
              ) : (
                <VisitRatingForm token={token} />
              )}
            </>
          )}
        </section>
      </main>
    </div>
  );
}
