import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { PriceNewsList } from "@/components/price-news/price-news";
import { load } from "@/server/ops/page";
import { priceNewsQuery } from "@/server/queries/price-news";

export const metadata = { title: "Price news" };

export default async function PriceNewsPage() {
  const data = await load(() => priceNewsQuery.run({}));
  const t = await getTranslations("priceNews");
  return (
    <>
      <PageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("subtitle")} />
      <PriceNewsList data={data} />
    </>
  );
}
