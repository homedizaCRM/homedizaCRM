import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { CallQueue, CallTeam } from "@/components/calls/call-queue";
import { PageHeader } from "@/components/crm/blocks";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { canUseCallQueue } from "@/server/policy";
import { callQueueQuery, callTeamQuery } from "@/server/queries/call-queue";
import { cn } from "@/lib/cn";

export const metadata = { title: "Calling queue" };

export default async function CallsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const ctx = await load(() => getTenantContext());
  if (!canUseCallQueue(ctx)) notFound();
  const sp = await searchParams;
  const t = await getTranslations("calls");
  const q = await load(() => callQueueQuery.run({}));
  const view = sp.view === "team" && q.can.team ? "team" : "mine";
  const team = view === "team" ? await load(() => callTeamQuery.run({})) : null;
  return (
    <>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {q.can.team ? (
        <nav aria-label={t("title")} className="glass-inset mb-5 inline-flex rounded-xl p-1">
          {(["mine", "team"] as const).map((v) => (
            <Link
              key={v}
              href={v === "team" ? "/calls?view=team" : "/calls"}
              aria-current={view === v ? "page" : undefined}
              className={cn(
                "focus-visible:ring-brand-600 flex min-h-10 items-center rounded-lg px-4 text-[14px] font-medium focus-visible:ring-2 focus-visible:outline-none",
                view === v ? "bg-brand-900 text-white" : "text-ink-soft hover:text-brand-900",
              )}
            >
              {t(`tabs.${v}`)}
            </Link>
          ))}
        </nav>
      ) : null}
      {team ? (
        <CallTeam d={team} settings={q.can.settings ? q.settings : null} />
      ) : (
        <CallQueue d={q} />
      )}
    </>
  );
}
