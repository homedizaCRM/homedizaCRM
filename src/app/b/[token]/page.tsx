import { Building2, ShieldCheck } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { BuyerCheckForm, BuyerSignOut } from "@/components/buyer/buyer-portal";
import { BuyerPortalBody } from "@/components/buyer/buyer-view";
import { buyerPortalQuery } from "@/server/queries/buyer-portal";
import { istDateKey } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Your home",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function BuyerPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations("buyer.page");
  const g = await buyerPortalQuery.run({ token }).catch(() => ({ state: "gone" as const }));
  const firm = g.state === "check" ? g.firmName : g.state === "open" ? g.view.firmName : "";
  const title =
    g.state === "open"
      ? t("hello", { name: g.view.buyerName })
      : g.state === "check"
        ? t("checkTitle")
        : t("goneTitle");
  return (
    <div className="app-backdrop min-h-dvh">
      <header className="glass-dark relative overflow-hidden px-4 pt-10 pb-28 text-white sm:px-8">
        <div
          aria-hidden
          className="bg-mint/15 pointer-events-none absolute -right-24 -bottom-24 size-96 rounded-full blur-3xl"
        />
        <div className="mx-auto flex max-w-3xl items-start justify-between gap-4">
          <div>
            {firm ? (
              <p className="text-mint flex items-center gap-2 text-[13px] font-medium tracking-widest uppercase">
                <Building2 className="size-4" aria-hidden /> {firm}
              </p>
            ) : null}
            <h1 className="mt-3 text-[30px] leading-tight font-semibold tracking-tight text-white sm:text-[36px]">
              {title}
            </h1>
            <p className="mt-2 flex items-center gap-2 text-[13px] text-white/75">
              <ShieldCheck className="text-mint size-4" aria-hidden /> {t("privacy")}
            </p>
          </div>
          {g.state === "open" ? <BuyerSignOut token={token} /> : null}
        </div>
      </header>
      <main className="mx-auto -mt-16 max-w-3xl px-4 pb-12 sm:px-8">
        {g.state === "open" ? (
          <BuyerPortalBody token={token} view={g.view} today={istDateKey(new Date())} />
        ) : (
          <div className="glass-shine rounded-[var(--radius-card)] p-5 sm:p-6">
            {g.state === "check" ? (
              <BuyerCheckForm
                token={token}
                firmName={g.firmName}
                method={g.method}
                locked={g.locked}
                emailHint={g.emailHint}
                hasPhone={g.hasPhone}
              />
            ) : (
              <p className="text-[15px]">{t("goneBody")}</p>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
