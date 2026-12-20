import { WorkflowsPanel } from "@/components/settings/workflows";
import { load } from "@/server/ops/page";
import { workflowList } from "@/server/queries/workflows";

export const metadata = { title: "Workflows" };

export default async function WorkflowsPage() {
  const data = await load(() => workflowList.run({}));
  return <WorkflowsPanel data={data} />;
}
