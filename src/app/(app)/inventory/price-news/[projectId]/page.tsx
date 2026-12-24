import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { TellBuyers } from "@/components/price-news/price-news";
import { load } from "@/server/ops/page";
import { projectNewsQuery } from "@/server/queries/price-news";
import { PRICE_ALERT_KINDS } from "@/lib/price-news";
import { isUuid } from "@/lib/uuid";

export const metadata = { title: "Price news" };

export default async function ProjectPriceNewsPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ kind?: string }>;
}) {
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const sp = await searchParams;
  const kind = PRICE_ALERT_KINDS.find((k) => k === sp.kind);
  const data = await load(() => projectNewsQuery.run({ projectId, kind }));
  const t = await getTranslations("priceNews");
  return (
    <>
      <Link
        href="/inventory/price-news"
        className="text-ink-soft hover:text-brand-900 mb-2 inline-flex h-10 items-center gap-1.5 text-[14px]"
      >
        <ArrowLeft className="size-4" aria-hidden /> {t("back")}
      </Link>
      <PageHeader eyebrow={t("title")} title={data.project.name} description={t("projectSub")} />
      {/* A new key per kind, so the form starts fresh with that kind's buyers. */}
      <TellBuyers key={data.kind} data={data} />
    </>
  );
}
