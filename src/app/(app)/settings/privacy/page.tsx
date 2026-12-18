import { PrivacyPanel } from "@/components/settings/privacy";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can } from "@/server/policy";
import { getFirmSettings, listPrivacyNotices } from "@/server/queries/firm";

export const metadata = { title: "Privacy" };

export default async function PrivacyPage() {
  const ctx = await load(() => getTenantContext());
  const settings = await load(() => getFirmSettings.run({}));
  const notices = await load(() => listPrivacyNotices.run({}));
  return (
    <PrivacyPanel
      notices={notices}
      retention={settings.retention}
      canManage={can(ctx, "privacy.manage")}
    />
  );
}
