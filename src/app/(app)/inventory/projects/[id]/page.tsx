import { notFound } from "next/navigation";
import { ProjectView } from "@/components/inventory/project-view";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can } from "@/server/policy";
import { customPanel } from "@/server/queries/custom-fields";
import { projectDetail } from "@/server/queries/inventory";
import { projectSharing } from "@/server/queries/sharing";
import { istDateKey } from "@/lib/format";
import { isUuid } from "@/lib/uuid";

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  if (!isUuid(id)) notFound();
  const ctx = await load(() => getTenantContext());
  const [d, custom, sharing] = await Promise.all([
    load(() => projectDetail.run({ id })),
    customPanel("project", id),
    // M18: live links and partner hold requests, for those who may share.
    can(ctx, "inventory.share") ? load(() => projectSharing.run({ projectId: id })) : null,
  ]);
  return (
    <ProjectView
      d={d}
      today={istDateKey(new Date())}
      custom={custom}
      sharing={sharing}
      tab={sp.tab === "partners" ? "partners" : undefined}
    />
  );
}
