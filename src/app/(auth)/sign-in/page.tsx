import { getTranslations } from "next-intl/server";
import { SignInForm } from "@/components/auth/sign-in-form";
import { Alert } from "@/components/ui/misc";

export const metadata = { title: "Sign in" };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string; next?: string }>;
}) {
  const sp = await searchParams;
  const t = await getTranslations("auth");
  // Only same-site relative paths, to avoid open redirects.
  const next = sp.next && /^\/(?!\/)[\w\-./?=&%]*$/.test(sp.next) ? sp.next : "/today";
  return (
    <div className="glass-shine rounded-[var(--radius-card)] p-6 sm:p-8">
      <h1 className="text-brand-900 text-[26px] font-semibold tracking-tight">
        {t("signInTitle")}
      </h1>
      <p className="text-ink-muted mt-1 mb-6 text-[14px]">{t("signInBody")}</p>
      {sp.reason === "idle" ? (
        <Alert tone="info" className="mb-4">
          {t("idle")}
        </Alert>
      ) : null}
      <SignInForm next={next} />
      <p className="text-ink-muted mt-6 text-[12px]">{t("terms")}</p>
    </div>
  );
}
