import { getTranslations } from "next-intl/server";
import { ResetPasswordForm } from "@/components/auth/sign-in-form";

export const metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const t = await getTranslations("auth");
  const token = !sp.error && sp.token && /^[\w-]{10,200}$/.test(sp.token) ? sp.token : null;
  return (
    <div className="glass-shine rounded-[var(--radius-card)] p-6 sm:p-8">
      <h1 className="text-brand-900 text-[26px] font-semibold tracking-tight">{t("resetTitle")}</h1>
      <p className="text-ink-muted mt-1 mb-6 text-[14px]">{t("resetBody")}</p>
      <ResetPasswordForm token={token} />
    </div>
  );
}
