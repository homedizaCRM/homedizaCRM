import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { MfaEnrol, MfaVerify } from "@/components/auth/mfa";
import { mfaEnabled } from "@/server/auth/mfa-mode";
import { getUserContext, listMyTenants } from "@/server/context";
import { load } from "@/server/ops/page";
import { requiresMfa, isRole } from "@/server/policy";

export const metadata = { title: "Two-step verification" };

export default async function MfaPage({
  searchParams,
}: {
  searchParams: Promise<{ setup?: string }>;
}) {
  if (!mfaEnabled()) redirect("/today");
  const sp = await searchParams;
  const user = await load(() => getUserContext({ allowPendingMfa: true }));
  const t = await getTranslations("mfa");
  const firms = await listMyTenants(user.userId);
  const required = firms.some((f) => isRole(f.role) && requiresMfa(f.role));

  let mode: "enrol" | "verify";
  if (user.mfaEnrolled && !user.mfaVerified) mode = "verify";
  else if (!user.mfaEnrolled || sp.setup === "1") mode = "enrol";
  else redirect("/today");

  return (
    <div className="glass-shine rounded-[var(--radius-card)] p-6 sm:p-8">
      <h1 className="text-brand-900 mb-4 text-[26px] font-semibold tracking-tight">
        {mode === "verify" ? t("verifyTitle") : t("enrolTitle")}
      </h1>
      {mode === "verify" ? <MfaVerify /> : <MfaEnrol required={required} />}
    </div>
  );
}
