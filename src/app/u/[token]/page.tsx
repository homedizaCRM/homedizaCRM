import { Building2, ShieldCheck } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { UnsubscribeForm } from "@/components/campaigns/campaigns";
import { unsubscribePageQuery } from "@/server/queries/campaigns";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Stop marketing messages",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function UnsubscribePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations("campaigns.unsubscribe");
  const g = await unsubscribePageQuery.run({ token }).catch(() => ({ state: "gone" as const }));
  const firm = g.state === "gone" ? "" : g.firmName;
  const title =
    g.state === "open" ? t("titleOpen") : g.state === "done" ? t("titleDone") : t("titleGone");
  return (
    <div className="app-backdrop min-h-dvh">
      <header className="glass-dark relative overflow-hidden px-4 pt-10 pb-28 text-white sm:px-8">
        <div className="mx-auto max-w-xl">
          {firm ? (
            <p className="text-mint flex items-center gap-2 text-[13px] font-medium tracking-widest uppercase">
              <Building2 className="size-4" aria-hidden /> {firm}
            </p>
          ) : null}
          <h1 className="mt-3 text-[30px] leading-tight font-semibold tracking-tight text-white">
            {title}
          </h1>
          <p className="mt-2 flex items-center gap-2 text-[13px] text-white/75">
            <ShieldCheck className="text-mint size-4" aria-hidden /> {t("privacy")}
          </p>
        </div>
      </header>
      <main className="mx-auto -mt-16 max-w-xl px-4 pb-12 sm:px-8">
        <div className="glass-shine rounded-[var(--radius-card)] p-5 sm:p-6">
          {g.state === "open" ? (
            <UnsubscribeForm token={token} firm={firm} />
          ) : (
            <p className="text-[15px]">
              {g.state === "done" ? t("bodyDone", { firm }) : t("bodyGone")}
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
