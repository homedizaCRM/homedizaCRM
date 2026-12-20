import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { WorkflowView } from "@/components/settings/workflows";
import { load } from "@/server/ops/page";
import { workflowDetail } from "@/server/queries/workflows";
import { isUuid } from "@/lib/uuid";

export const metadata = { title: "Workflow" };

export default async function WorkflowPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const d = await load(() => workflowDetail.run({ id }));
  const t = await getTranslations("workflows");
  return (
    <>
      <Link
        href="/settings/workflows"
        className="text-ink-soft hover:text-brand-900 mb-4 inline-flex h-10 items-center gap-1.5 text-[14px]"
      >
        <ArrowLeft className="size-4" aria-hidden /> {t("back")}
      </Link>
      <WorkflowView d={d} />
    </>
  );
}
