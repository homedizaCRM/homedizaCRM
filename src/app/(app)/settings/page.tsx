import { redirect } from "next/navigation";
import { FirmForm } from "@/components/settings/firm-form";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can } from "@/server/policy";
import { getFirmSettings } from "@/server/queries/firm";
import { myDigestQuery } from "@/server/queries/digest";
import { FirmDigestSwitch } from "@/components/today/digest";

export const metadata = { title: "Settings" };

export default async function FirmSettingsPage() {
  const ctx = await load(() => getTenantContext());
  // Someone who can only manage billing lands on their one settings page.
  if (!can(ctx, "settings.read") && can(ctx, "billing.manage")) redirect("/settings/billing");
  const [firm, digest] = await Promise.all([
    load(() => getFirmSettings.run({})),
    load(() => myDigestQuery.run({})),
  ]);
  return (
    <div className="space-y-6">
      <FirmForm firm={firm} canEdit={can(ctx, "settings.manage")} />
      <FirmDigestSwitch on={digest.firmOn} canEdit={can(ctx, "settings.manage")} />
    </div>
  );
}
