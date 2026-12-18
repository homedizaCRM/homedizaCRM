import { Users } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { EmptyState, PageHeader } from "@/components/crm/blocks";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { assert } from "@/server/policy";

export const metadata = { title: "Leads" };

export default async function Page() {
  const ctx = await load(() => getTenantContext());
  await load(async () => assert(ctx, "lead.read"));
  const t = await getTranslations("leads");
  return (
    <>
      <PageHeader title={t("title")} />
      <EmptyState icon={Users} title={t("emptyTitle")} body={t("emptyBody")} />
    </>
  );
}
