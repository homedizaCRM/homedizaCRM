import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { ImportWizard } from "@/components/leads/import-wizard";
import { load } from "@/server/ops/page";
import { getImportQuery } from "@/server/queries/leads";

export const metadata = { title: "Import leads" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ImportRunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const data = await load(() => getImportQuery.run({ importId: id }));
  const t = await getTranslations("import");
  return (
    <>
      <PageHeader title={t("title")} description={data.import.fileName} />
      <div className="max-w-5xl">
        <ImportWizard data={data} />
      </div>
    </>
  );
}
