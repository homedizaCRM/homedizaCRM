import { WhatsappPanel } from "@/components/settings/whatsapp";
import { load } from "@/server/ops/page";
import { integrationSettings } from "@/server/queries/followups";

export const metadata = { title: "WhatsApp and calls" };

export default async function WhatsappSettingsPage() {
  const data = await load(() => integrationSettings.run({}));
  return <WhatsappPanel data={data} />;
}
