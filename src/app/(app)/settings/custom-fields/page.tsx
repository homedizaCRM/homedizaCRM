import { CustomFieldsSettings } from "@/components/settings/custom-fields";
import { load } from "@/server/ops/page";
import { customFieldList } from "@/server/queries/custom-fields";

export const metadata = { title: "Custom fields" };

export default async function CustomFieldsPage() {
  const data = await load(() => customFieldList.run({}));
  return <CustomFieldsSettings rows={data.rows} canManage={data.canManage} />;
}
