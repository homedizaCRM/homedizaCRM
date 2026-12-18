import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { ImportUpload } from "@/components/leads/import-wizard";
import { load } from "@/server/ops/page";
import { listImports } from "@/server/queries/leads";

export const metadata = { title: "Import leads" };

export default async function ImportPage() {
  const recent = await load(() => listImports.run({}));
  const t = await getTranslations("import");
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      <div className="max-w-4xl">
        <ImportUpload recent={recent} />
      </div>
    </>
  );
}
