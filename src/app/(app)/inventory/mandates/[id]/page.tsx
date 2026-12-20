import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { MandateView } from "@/components/inventory/mandates";
import { load } from "@/server/ops/page";
import { mandateDetail } from "@/server/queries/mandates";
import { isUuid } from "@/lib/uuid";

export const metadata = { title: "Mandate" };

export default async function MandatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const d = await load(() => mandateDetail.run({ id }));
  const t = await getTranslations("mandates");
  return (
    <>
      <Link
        href="/inventory?tab=mandates"
        className="text-ink-soft hover:text-brand-900 mb-4 inline-flex h-10 items-center gap-1.5 text-[14px]"
      >
        <ArrowLeft className="size-4" aria-hidden /> {t("back")}
      </Link>
      <MandateView d={d} />
    </>
  );
}
