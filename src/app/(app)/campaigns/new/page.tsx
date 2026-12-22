import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { CampaignEditor } from "@/components/campaigns/campaigns";
import { PageHeader } from "@/components/crm/blocks";
import { load } from "@/server/ops/page";
import { campaignsPageQuery } from "@/server/queries/campaigns";
import { istDateKey } from "@/lib/format";

export const metadata = { title: "New campaign" };

export default async function NewCampaignPage() {
  const data = await load(() => campaignsPageQuery.run({}));
  const t = await getTranslations("campaigns");
  return (
    <>
      <Link
        href="/campaigns"
        className="text-ink-soft hover:text-brand-900 focus-visible:ring-brand-600 mb-3 inline-flex min-h-10 items-center gap-1 rounded-lg text-[13px] font-medium focus-visible:ring-2 focus-visible:outline-none"
      >
        <ArrowLeft className="size-4" aria-hidden /> {t("report.back")}
      </Link>
      <PageHeader title={t("editor.titleNew")} />
      <CampaignEditor options={data} initial={null} today={istDateKey(new Date())} />
    </>
  );
}
