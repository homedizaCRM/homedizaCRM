import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { ReferralsPanel } from "@/components/referrals/referrals";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can } from "@/server/policy";
import { referralsQuery, rewardsQuery } from "@/server/queries/referrals";

export const metadata = { title: "Referrals" };

/** Sales sees referrers and friends in their scope; Accounts sees the rewards to pay. */
export default async function ReferralsPage() {
  const ctx = await load(() => getTenantContext());
  const t = await getTranslations("referrals");
  const pays = can(ctx, "referral.payout");
  const [data, rewards] = await Promise.all([
    can(ctx, "lead.read") || !pays ? load(() => referralsQuery.run({})) : Promise.resolve(null),
    pays ? load(() => rewardsQuery.run({})) : Promise.resolve(null),
  ]);
  return (
    <>
      <PageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("subtitle")} />
      <ReferralsPanel data={data} rewards={rewards} />
    </>
  );
}
