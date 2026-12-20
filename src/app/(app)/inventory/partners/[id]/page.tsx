import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PartnerLiveView } from "@/components/inventory/sharing";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can } from "@/server/policy";
import { partnerLinkOpen } from "@/server/queries/sharing";
import { isUuid } from "@/lib/uuid";

export const metadata = { title: "Partner inventory" };
export const dynamic = "force-dynamic";

export default async function PartnerLinkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const ctx = await load(() => getTenantContext());
  const d = await load(() => partnerLinkOpen.run({ id }));
  const t = await getTranslations("sharing");
  return (
    <div className="space-y-4">
      <Link
        href="/inventory?tab=partners"
        className="text-ink-soft hover:text-brand-900 inline-flex h-10 items-center gap-1.5 text-[14px]"
      >
        <ArrowLeft className="size-4" aria-hidden /> {t("partners.back")}
      </Link>
      <PartnerLiveView
        d={d}
        canHold={can(ctx, "inventory.hold")}
        canRemove={can(ctx, "inventory.share")}
      />
    </div>
  );
}
