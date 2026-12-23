import { HeartHandshake } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { ReferralForm } from "@/components/public/referral-form";
import { referralPageQuery } from "@/server/queries/referrals";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "A friend's recommendation",
  robots: { index: false, follow: false },
};

export default async function ReferralPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations("referrals.public");
  const tp = await getTranslations("publicForm");
  const data = await referralPageQuery.run({ token }).catch(() => null);
  return (
    <div className="app-backdrop min-h-dvh">
      <header className="glass-dark relative overflow-hidden px-4 pt-10 pb-28 text-white sm:px-8">
        <div
          aria-hidden
          className="bg-mint/15 pointer-events-none absolute -right-24 -bottom-24 size-96 rounded-full blur-3xl"
        />
        <div className="mx-auto max-w-xl">
          <p className="text-mint flex items-center gap-2 text-[13px] font-medium tracking-widest uppercase">
            <HeartHandshake className="size-4" aria-hidden /> {t("eyebrow")}
          </p>
          <h1 className="mt-3 text-[30px] leading-tight font-semibold tracking-tight text-white">
            {data ? t("title", { name: data.referrer, firm: data.firmName }) : t("gone")}
          </h1>
          {data ? (
            <p className="mt-2 text-[15px] text-white/75">{t("intro", { firm: data.firmName })}</p>
          ) : null}
        </div>
      </header>
      <main className="mx-auto -mt-16 max-w-xl px-4 pb-12 sm:px-8">
        {data ? (
          <ReferralForm token={token} firm={data.firmName} />
        ) : (
          <div className="glass-shine rounded-[var(--radius-card)] p-6 text-[15px]">
            {t("gone")}
          </div>
        )}
        <p className="text-ink-muted mt-6 text-center text-[12px]">{tp("poweredBy")}</p>
      </main>
    </div>
  );
}
