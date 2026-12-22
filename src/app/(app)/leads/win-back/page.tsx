import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { WinbackPanel } from "@/components/winback/winback";
import { load } from "@/server/ops/page";
import { winbackQuery } from "@/server/queries/winback";

export const metadata = { title: "Worth another try" };

export default async function WinbackPage() {
  const data = await load(() => winbackQuery.run({}));
  const t = await getTranslations("winback");
  return (
    <>
      <PageHeader eyebrow={t("eyebrow")} title={t("title")} description={t("subtitle")} />
      <WinbackPanel data={data} />
    </>
  );
}
