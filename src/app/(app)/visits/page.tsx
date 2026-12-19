import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { VisitBoard } from "@/components/visits/visit-board";
import { load } from "@/server/ops/page";
import { listVisits } from "@/server/queries/followups";

export const metadata = { title: "Visits" };

const RANGES = ["today", "week", "past"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const range = RANGES.find((r) => r === sp.range) ?? "week";
  const agent =
    typeof sp.agent === "string" && (sp.agent === "me" || UUID.test(sp.agent))
      ? sp.agent
      : undefined;
  const data = await load(() => listVisits.run({ range, ...(agent ? { agentId: agent } : {}) }));
  const t = await getTranslations("visits");
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      <VisitBoard data={data} range={range} agentId={agent} />
    </>
  );
}
