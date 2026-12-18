import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { LeadForm } from "@/components/leads/lead-form";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { canCreateLead, ForbiddenError } from "@/server/policy";
import { leadFormOptions } from "@/server/queries/leads";

export const metadata = { title: "New lead" };

export default async function NewLeadPage() {
  const ctx = await load(() => getTenantContext());
  await load(async () => {
    if (!canCreateLead(ctx)) throw new ForbiddenError("lead.create");
  });
  const options = await load(() => leadFormOptions.run({}));
  const t = await getTranslations("leads.form");
  const partner = options.can.partner;
  return (
    <>
      <PageHeader
        title={partner ? t("registerTitle") : t("title")}
        description={partner ? t("registerBody") : undefined}
      />
      <div className="max-w-4xl">
        <LeadForm options={options} />
      </div>
    </>
  );
}
