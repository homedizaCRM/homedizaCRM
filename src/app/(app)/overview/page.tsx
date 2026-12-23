import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/crm/blocks";
import { Overview } from "@/components/overview/overview";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { canSeeFirmOverview } from "@/server/policy";
import { overviewQuery } from "@/server/queries/overview";

export const metadata = { title: "Overview" };

export default async function OverviewPage() {
  const ctx = await load(() => getTenantContext());
  // The query enforces this too; here it just avoids an error page for staff who follow a link.
  if (!canSeeFirmOverview(ctx)) notFound();
  const t = await getTranslations("overview");
  const d = await load(() => overviewQuery.run({}));
  return (
    <>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <Overview d={d} />
    </>
  );
}
