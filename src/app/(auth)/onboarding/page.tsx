import { getTranslations } from "next-intl/server";
import { CreateFirmForm, FirmPicker } from "@/components/auth/onboarding";
import { getUserContext, listMyTenants } from "@/server/context";
import { load } from "@/server/ops/page";

export const metadata = { title: "Set up your firm" };

export default async function OnboardingPage() {
  const user = await load(() => getUserContext());
  const firms = await listMyTenants(user.userId);
  const t = await getTranslations("onboarding");
  return (
    <div className="space-y-6">
      {firms.length > 0 ? (
        <div className="glass-shine rounded-[var(--radius-card)] p-6 sm:p-8">
          <h1 className="text-brand-900 mb-4 text-[22px] font-semibold tracking-tight">
            {t("pickTitle")}
          </h1>
          <FirmPicker firms={firms} />
        </div>
      ) : null}
      <div className="glass-shine rounded-[var(--radius-card)] p-6 sm:p-8">
        <h1 className="text-brand-900 text-[26px] font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-ink-muted mt-1 mb-6 text-[14px]">{t("body")}</p>
        <CreateFirmForm />
        <p className="text-ink-muted mt-6 text-[12px]">{t("invited")}</p>
      </div>
    </div>
  );
}
