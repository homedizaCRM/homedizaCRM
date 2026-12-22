import { redirect } from "next/navigation";
import { FirmForm } from "@/components/settings/firm-form";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can } from "@/server/policy";
import { getFirmSettings } from "@/server/queries/firm";
import { myDigestQuery } from "@/server/queries/digest";
import { FirmDigestSwitch } from "@/components/today/digest";
import { FirmCalendarSwitch } from "@/components/visits/calendar-link";
import { firmCalendarQuery } from "@/server/queries/calendar";
import { winbackSettingsQuery } from "@/server/queries/winback";
import { WinbackSettingsCard } from "@/components/winback/winback";

export const metadata = { title: "Settings" };

export default async function FirmSettingsPage() {
  const ctx = await load(() => getTenantContext());
  // Someone who can only manage billing lands on their one settings page.
  if (!can(ctx, "settings.read") && can(ctx, "billing.manage")) redirect("/settings/billing");
  const [firm, digest, calendar, winback] = await Promise.all([
    load(() => getFirmSettings.run({})),
    load(() => myDigestQuery.run({})),
    load(() => firmCalendarQuery.run({})),
    load(() => winbackSettingsQuery.run({})),
  ]);
  return (
    <div className="space-y-6">
      <FirmForm firm={firm} canEdit={can(ctx, "settings.manage")} />
      <FirmDigestSwitch on={digest.firmOn} canEdit={can(ctx, "settings.manage")} />
      <FirmCalendarSwitch on={calendar.on} canEdit={can(ctx, "settings.manage")} />
      <WinbackSettingsCard s={winback} canEdit={can(ctx, "settings.manage")} />
    </div>
  );
}
