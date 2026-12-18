import { Handshake } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { EmptyState, PageHeader } from "@/components/crm/blocks";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { assert } from "@/server/policy";

export const metadata = { title: "Bookings" };

export default async function Page() {
  const ctx = await load(() => getTenantContext());
  await load(async () => assert(ctx, "booking.read"));
  const t = await getTranslations("bookings");
  return (
    <>
      <PageHeader title={t("title")} />
      <EmptyState icon={Handshake} title={t("emptyTitle")} body={t("emptyBody")} />
    </>
  );
}
