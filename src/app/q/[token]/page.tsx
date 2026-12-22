import { Building2, CalendarClock, Download, ShieldCheck } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { CostSheet } from "@/components/quotes/cost-sheet";
import { buttonVariants } from "@/components/ui/button";
import { publicQuoteQuery } from "@/server/queries/quotes";
import { formatArea, formatDate } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Your cost sheet",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function QuoteLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations("quotes");
  const r = await publicQuoteQuery.run({ token }).catch(() => null);
  const d = r && r.state === "open" ? r : null;
  const q = d?.quote;
  const flat = q
    ? [q.unit.projectName ?? q.unit.society, q.unit.towerName, q.unit.unitNumber]
        .filter(Boolean)
        .join(" · ")
    : "";
  return (
    <div className="app-backdrop min-h-dvh">
      <header className="glass-dark relative overflow-hidden px-4 pt-10 pb-28 text-white sm:px-8">
        <div
          aria-hidden
          className="bg-mint/15 pointer-events-none absolute -right-24 -bottom-24 size-96 rounded-full blur-3xl"
        />
        <div className="mx-auto max-w-3xl">
          {d ? (
            <p className="text-mint flex items-center gap-2 text-[13px] font-medium tracking-widest uppercase">
              <Building2 className="size-4" aria-hidden /> {d.firm.name}
            </p>
          ) : null}
          <h1 className="mt-3 text-[30px] leading-tight font-semibold tracking-tight text-white sm:text-[36px]">
            {d ? t("public.title", { name: d.buyerFirstName }) : t("public.goneTitle")}
          </h1>
          {d && q ? (
            <p className="mt-1 text-[15px] text-white/80">
              {flat}
              {q.unit.bhk ? ` · ${t("bhk", { n: q.unit.bhk })}` : ""}
            </p>
          ) : null}
        </div>
      </header>
      <main className="mx-auto -mt-16 max-w-3xl space-y-5 px-4 pb-12 sm:px-8">
        {!d || !q ? (
          <div className="glass-shine rounded-[var(--radius-card)] p-6 text-[15px]">
            {t("public.gone")}
          </div>
        ) : (
          <>
            <section className="glass-shine space-y-4 rounded-[var(--radius-card)] p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-brand-900 text-xl font-semibold tracking-tight">
                  {t("public.sheet")}
                </h2>
                <span className="text-ink-soft flex items-center gap-1.5 text-[13px]">
                  <CalendarClock className="size-4" aria-hidden />
                  {q.expired
                    ? t("public.expired", { date: formatDate(q.validTill) })
                    : t("public.validTill", { date: formatDate(q.validTill) })}
                </span>
              </div>
              <ul className="text-ink-soft flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                {q.unit.carpetSqft ? (
                  <li>{t("detail.carpet", { area: formatArea(q.unit.carpetSqft) })}</li>
                ) : null}
                {q.unit.superSqft ? (
                  <li>{t("detail.super", { area: formatArea(q.unit.superSqft) })}</li>
                ) : null}
                {q.unit.floor !== null ? <li>{t("pdf.floor", { n: q.unit.floor })}</li> : null}
                {q.unit.reraNumber ? (
                  <li className="flex items-center gap-1">
                    <ShieldCheck className="size-3.5" aria-hidden />
                    {t("pdf.rera", { n: q.unit.reraNumber })}
                  </li>
                ) : null}
              </ul>
              <CostSheet b={q.breakdown} />
              {q.note ? (
                <p className="glass-inset text-ink-soft rounded-2xl px-4 py-3 text-[14px]">
                  {q.note}
                </p>
              ) : null}
              <a
                href={`/q/${token}/pdf`}
                className={buttonVariants({ variant: "primary", className: "w-full sm:w-auto" })}
              >
                <Download className="size-4" aria-hidden /> {t("public.download")}
              </a>
            </section>
            <p className="text-ink-muted px-1 text-[12px]">
              {d.agentName
                ? t("public.from", { agent: d.agentName, firm: d.firm.name })
                : t("public.fromFirm", { firm: d.firm.name })}{" "}
              {t("public.number", { n: q.number })} {t("disclaimer")}
            </p>
          </>
        )}
      </main>
    </div>
  );
}
