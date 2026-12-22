import { BuyerSettings } from "@/components/buyer/buyer-portal";
import { PaymentReminderSettings } from "@/components/buyer/payment-reminders";
import { PaperTemplateSettings } from "@/components/papers/papers";
import { load } from "@/server/ops/page";
import { paperTemplatesQuery } from "@/server/queries/booking-papers";
import { buyerSettingsQuery } from "@/server/queries/buyer-portal";
import { reminderSettingsQuery } from "@/server/queries/payment-reminders";

export const metadata = { title: "Buyer page" };

export default async function BuyerSettingsPage() {
  const [d, r, papers] = await Promise.all([
    load(() => buyerSettingsQuery.run({})),
    load(() => reminderSettingsQuery.run({})),
    load(() => paperTemplatesQuery.run({})),
  ]);
  return (
    <div className="space-y-6">
      <BuyerSettings check={d.check} />
      <PaymentReminderSettings data={r} />
      <PaperTemplateSettings rows={papers} />
    </div>
  );
}
