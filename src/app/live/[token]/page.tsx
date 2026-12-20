import { Building2, Radio } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { LiveGrid, LiveRefresh } from "@/components/inventory/sharing";
import { livePage } from "@/server/queries/sharing";
import { formatDate, formatTime } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Live availability",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function LivePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations("sharing");
  const view = await livePage.run({ token }).catch(() => null);
  return (
    <div className="app-backdrop min-h-dvh">
      <header className="glass-dark relative overflow-hidden px-4 pt-10 pb-28 text-white sm:px-8">
        <div
          aria-hidden
          className="bg-mint/15 pointer-events-none absolute -right-24 -bottom-24 size-96 rounded-full blur-3xl"
        />
        <div className="mx-auto max-w-5xl">
          <p className="text-mint flex items-center gap-2 text-[13px] font-medium tracking-widest uppercase">
            <Building2 className="size-4" aria-hidden /> {view?.firmName}
          </p>
          <h1 className="mt-3 text-[30px] leading-tight font-semibold tracking-tight text-white sm:text-[36px]">
            {view ? view.project.name : t("public.notFoundTitle")}
          </h1>
          {view ? (
            <>
              <p className="mt-1 text-[15px] text-white/80">
                {view.project.locality}, {view.project.city}
                {view.project.reraNumber ? ` · ${t("rera", { n: view.project.reraNumber })}` : ""}
                {view.project.possessionDate
                  ? ` · ${t("possession", { date: formatDate(view.project.possessionDate) })}`
                  : ""}
              </p>
              <p className="mt-3 flex items-center gap-2 text-[13px] text-white/75">
                <Radio className="text-mint size-3.5" aria-hidden />
                {t("public.for", { partner: view.partnerName })} ·{" "}
                {t("updated", { at: formatTime(view.at) })}
              </p>
            </>
          ) : null}
        </div>
      </header>
      <main className="mx-auto -mt-16 max-w-5xl px-4 pb-12 sm:px-8">
        <div className="glass-shine rounded-[var(--radius-card)] p-5 sm:p-6">
          {view ? (
            <>
              <LiveGrid view={view} />
              <p className="text-ink-muted mt-6 text-[12px]">
                {t("public.footer", { date: formatDate(view.expiresAt) })}
              </p>
              <LiveRefresh />
            </>
          ) : (
            <p className="text-[15px]">{t("public.notFound")}</p>
          )}
        </div>
      </main>
    </div>
  );
}
