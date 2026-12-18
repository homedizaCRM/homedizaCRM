import { FirmForm } from "@/components/settings/firm-form";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can } from "@/server/policy";
import { getFirmSettings } from "@/server/queries/firm";

export const metadata = { title: "Settings" };

export default async function FirmSettingsPage() {
  const ctx = await load(() => getTenantContext());
  const firm = await load(() => getFirmSettings.run({}));
  return <FirmForm firm={firm} canEdit={can(ctx, "settings.manage")} />;
}
