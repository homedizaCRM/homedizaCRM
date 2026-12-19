import { RoutingPanel } from "@/components/settings/routing";
import { load } from "@/server/ops/page";
import { getRouting } from "@/server/queries/inbound";

export const metadata = { title: "Routing" };

export default async function RoutingPage() {
  const data = await load(() => getRouting.run({}));
  return <RoutingPanel data={data} />;
}
