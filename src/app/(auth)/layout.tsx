import { Home } from "lucide-react";
import { getTranslations } from "next-intl/server";

export const dynamic = "force-dynamic";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations();
  return (
    <div className="app-backdrop grid min-h-dvh lg:grid-cols-2">
      <section className="glass-dark relative hidden overflow-hidden p-12 text-white lg:flex lg:flex-col">
        <div
          aria-hidden
          className="bg-mint/15 pointer-events-none absolute -bottom-24 -left-24 size-96 rounded-full blur-3xl"
        />
        <div className="flex items-center gap-2.5">
          <span className="bg-mint text-brand-950 inline-flex size-10 items-center justify-center rounded-xl">
            <Home className="size-5" aria-hidden />
          </span>
          <span className="text-[18px] font-semibold tracking-tight">{t("app.name")}</span>
        </div>
        <div className="mt-auto max-w-md">
          <p className="text-mint text-[13px] font-medium tracking-widest uppercase">
            {t("app.tagline")}
          </p>
          <h1 className="mt-3 text-[34px] leading-tight font-semibold tracking-tight text-white">
            {t("auth.heroTitle")}
          </h1>
          <p className="mt-3 text-[15px] text-white/70">{t("auth.heroBody")}</p>
        </div>
      </section>
      <main className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">{children}</div>
      </main>
    </div>
  );
}
