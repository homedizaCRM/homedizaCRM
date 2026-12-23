import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { ResaleDealView } from "@/components/inventory/resale";
import { load } from "@/server/ops/page";
import { resaleDealQuery } from "@/server/queries/resale";
import { istDateKey } from "@/lib/format";
import { isUuid } from "@/lib/uuid";

export const metadata = { title: "Resale deal" };

export default async function ResaleDealPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const d = await load(() => resaleDealQuery.run({ id }));
  const t = await getTranslations("resale");
  const ti = await getTranslations("inventory");
  return (
    <>
      <Link
        href="/inventory?tab=resale"
        className="text-ink-soft hover:text-brand-900 mb-4 inline-flex h-10 items-center gap-1.5 text-[14px]"
      >
        <ArrowLeft className="size-4" aria-hidden /> {ti("tabs.resale")}
      </Link>
      <PageHeader
        eyebrow={ti("tabs.resale")}
        title={d.deal.unit}
        description={`${t("sellerLine", { name: d.deal.sellerName })} · ${t("buyerLine", { name: d.deal.buyerName ?? t("unit.otherBuyer") })}`}
      />
      <ResaleDealView d={d} today={istDateKey(new Date())} />
    </>
  );
}
