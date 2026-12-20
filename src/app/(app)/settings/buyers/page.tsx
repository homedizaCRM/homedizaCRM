import { BuyerSettings } from "@/components/buyer/buyer-portal";
import { load } from "@/server/ops/page";
import { buyerSettingsQuery } from "@/server/queries/buyer-portal";

export const metadata = { title: "Buyer page" };

export default async function BuyerSettingsPage() {
  const d = await load(() => buyerSettingsQuery.run({}));
  return <BuyerSettings check={d.check} />;
}
