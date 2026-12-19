import { PrivacyPanel } from "@/components/settings/privacy";
import { DataRequestsPanel } from "@/components/settings/data-requests";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can } from "@/server/policy";
import { dataRequestList } from "@/server/queries/data-requests";
import { getFirmSettings, listPrivacyNotices } from "@/server/queries/firm";
import { istDateKey } from "@/lib/format";
import { isUuid } from "@/lib/uuid";

export const metadata = { title: "Privacy" };

export default async function PrivacyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const ctx = await load(() => getTenantContext());
  const settings = await load(() => getFirmSettings.run({}));
  const notices = await load(() => listPrivacyNotices.run({}));
  const canManage = can(ctx, "privacy.manage");
  const requests = canManage ? await load(() => dataRequestList.run({})) : null;
  const lead = typeof sp.lead === "string" && isUuid(sp.lead) ? sp.lead : undefined;
  return (
    <div className="space-y-10">
      {requests ? (
        <DataRequestsPanel rows={requests.rows} today={istDateKey(new Date())} leadId={lead} />
      ) : null}
      <PrivacyPanel notices={notices} retention={settings.retention} canManage={canManage} />
    </div>
  );
}
