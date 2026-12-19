import { SourcesPanel } from "@/components/settings/sources";
import { load } from "@/server/ops/page";
import { inboundLog, listSources } from "@/server/queries/inbound";

export const metadata = { title: "Lead sources" };

export default async function SourcesPage() {
  const [data, log] = await Promise.all([
    load(() => listSources.run({})),
    load(() => inboundLog.run({})),
  ]);
  return <SourcesPanel data={data} log={log.rows} />;
}
