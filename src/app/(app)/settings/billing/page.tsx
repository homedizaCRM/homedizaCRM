import { notFound } from "next/navigation";
import { BillingPanel } from "@/components/settings/billing";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can } from "@/server/policy";
import { billingOverview } from "@/server/queries/billing";

export const metadata = { title: "Billing" };

export default async function BillingPage() {
  const ctx = await load(() => getTenantContext());
  if (!can(ctx, "billing.manage")) notFound();
  const o = await load(() => billingOverview.run({}));
  return <BillingPanel o={o} canEditFirm={can(ctx, "settings.manage")} />;
}
