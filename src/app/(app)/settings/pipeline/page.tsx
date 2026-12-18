import { PipelinePanel } from "@/components/settings/pipeline";
import { load } from "@/server/ops/page";
import { getPipeline } from "@/server/queries/leads";

export const metadata = { title: "Pipeline" };

export default async function PipelinePage() {
  const pipeline = await load(() => getPipeline.run({}));
  return <PipelinePanel pipeline={pipeline} />;
}
