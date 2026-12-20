import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { OwnerView } from "@/components/inventory/owners";
import { load } from "@/server/ops/page";
import { ownerDetail } from "@/server/queries/owners";
import { isUuid } from "@/lib/uuid";

export const metadata = { title: "Owner" };

export default async function OwnerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const d = await load(() => ownerDetail.run({ ownerId: id }));
  const t = await getTranslations("owners");
  return (
    <>
      <Link
        href="/inventory?tab=owners"
        className="text-ink-soft hover:text-brand-900 mb-4 inline-flex h-10 items-center gap-1.5 text-[14px]"
      >
        <ArrowLeft className="size-4" aria-hidden /> {t("back")}
      </Link>
      <OwnerView d={d} />
    </>
  );
}
