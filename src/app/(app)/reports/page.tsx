import { BarChart3 } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { EmptyState, PageHeader } from "@/components/crm/blocks";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { assert } from "@/server/policy";

export const metadata = { title: "Reports" };

export default async function Page() {
  const ctx = await load(() => getTenantContext());
  await load(async () => assert(ctx, "report.read"));
  const t = await getTranslations("reports");
  return (
    <>
      <PageHeader title={t("title")} />
      <EmptyState icon={BarChart3} title={t("emptyTitle")} body={t("emptyBody")} />
    </>
  );
}
