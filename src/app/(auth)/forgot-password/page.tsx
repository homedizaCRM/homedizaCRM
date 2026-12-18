import { getTranslations } from "next-intl/server";
import { ForgotPasswordForm } from "@/components/auth/sign-in-form";

export const metadata = { title: "Forgot password" };

export default async function ForgotPasswordPage() {
  const t = await getTranslations("auth");
  return (
    <div className="glass-shine rounded-[var(--radius-card)] p-6 sm:p-8">
      <h1 className="text-brand-900 text-[26px] font-semibold tracking-tight">
        {t("forgotTitle")}
      </h1>
      <p className="text-ink-muted mt-1 mb-6 text-[14px]">{t("forgotBody")}</p>
      <ForgotPasswordForm />
    </div>
  );
}
