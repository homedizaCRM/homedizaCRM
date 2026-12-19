import { notFound } from "next/navigation";
import { ProjectView } from "@/components/inventory/project-view";
import { load } from "@/server/ops/page";
import { customPanel } from "@/server/queries/custom-fields";
import { projectDetail } from "@/server/queries/inventory";
import { istDateKey } from "@/lib/format";
import { isUuid } from "@/lib/uuid";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [d, custom] = await Promise.all([
    load(() => projectDetail.run({ id })),
    customPanel("project", id),
  ]);
  return <ProjectView d={d} today={istDateKey(new Date())} custom={custom} />;
}
