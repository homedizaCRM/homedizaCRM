import { getTranslations } from "next-intl/server";
import { SignUpForm } from "@/components/auth/sign-in-form";
import { safeNext } from "@/lib/safe-next";

export const metadata = { title: "Create account" };

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const sp = await searchParams;
  const t = await getTranslations("auth");
  return (
    <div className="glass-shine rounded-[var(--radius-card)] p-6 sm:p-8">
      <h1 className="text-brand-900 text-[26px] font-semibold tracking-tight">
        {t("signUpTitle")}
      </h1>
      <p className="text-ink-muted mt-1 mb-6 text-[14px]">{t("signUpBody")}</p>
      <SignUpForm next={safeNext(sp.next)} />
      <p className="text-ink-muted mt-6 text-[12px]">{t("terms")}</p>
    </div>
  );
}
