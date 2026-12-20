import { ChannelPartnerSettings } from "@/components/channel/channel-partners";
import { load } from "@/server/ops/page";
import { channelPartnerList } from "@/server/queries/channel-partners";

export const metadata = { title: "Channel partners" };

export default async function ChannelPartnersPage() {
  const data = await load(() => channelPartnerList.run({}));
  return <ChannelPartnerSettings data={data} />;
}
