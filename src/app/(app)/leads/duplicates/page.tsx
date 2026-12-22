import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { DuplicatesPanel } from "@/components/leads/duplicates";
import { load } from "@/server/ops/page";
import { duplicatesQuery } from "@/server/queries/duplicates";

export const metadata = { title: "Duplicate leads" };

export default async function DuplicatesPage() {
  const data = await load(() => duplicatesQuery.run({}));
  const t = await getTranslations("duplicates");
  return (
    <>
      <PageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("subtitle")} />
      <DuplicatesPanel data={data} />
    </>
  );
}
