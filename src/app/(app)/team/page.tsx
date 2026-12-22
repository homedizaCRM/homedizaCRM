import { CalendarCheck2, ChevronLeft, ChevronRight, Handshake, IndianRupee } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { KpiCard, PageHeader } from "@/components/crm/blocks";
import { HandoverPanel } from "@/components/team/handover";
import { IncentivesPanel, TeamBoard } from "@/components/team/team";
import { getTenantContext } from "@/server/context";
import { can } from "@/server/policy";
import { handoverQuery } from "@/server/queries/handover";
import { load } from "@/server/ops/page";
import { thisMonth } from "@/server/domain/targets";
import { incentivesQuery, teamBoardQuery } from "@/server/queries/targets";
import { cn } from "@/lib/cn";
import { formatINR, formatMonth, istDateKey } from "@/lib/format";
import { monthStart, prevMonth } from "@/lib/targets";

export const metadata = { title: "Team" };

type SP = Record<string, string | string[] | undefined>;
const TABS = ["targets", "incentives", "handover"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function nextMonth(month: string) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

export default async function TeamPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const t = await getTranslations("team");
  const current = thisMonth();
  const month =
    typeof sp.month === "string" && monthStart(sp.month) && sp.month <= current
      ? sp.month
      : current;
  const ctx = await load(() => getTenantContext());
  const canHandover = can(ctx, "lead.reassign");
  const tabs = TABS.filter((k) => k !== "handover" || canHandover);
  const tab = tabs.find((x) => x === sp.tab) ?? "targets";
  const qs = (k: (typeof TABS)[number], m: string) =>
    `/team?${new URLSearchParams({ ...(k === "targets" ? {} : { tab: k }), month: m })}`;

  const monthNav = (
    <div className="flex items-center gap-1">
      <Link
        href={qs(tab, prevMonth(month))}
        aria-label={t("prevMonth")}
        className="text-ink-soft hover:text-brand-900 hover:bg-brand-50 focus-visible:ring-brand-600 inline-flex size-10 items-center justify-center rounded-xl focus-visible:ring-2 focus-visible:outline-none"
      >
        <ChevronLeft className="size-5" aria-hidden />
      </Link>
      <span className="text-brand-900 min-w-36 text-center text-[15px] font-semibold">
        {formatMonth(month)}
      </span>
      {month < current ? (
        <Link
          href={qs(tab, nextMonth(month))}
          aria-label={t("nextMonth")}
          className="text-ink-soft hover:text-brand-900 hover:bg-brand-50 focus-visible:ring-brand-600 inline-flex size-10 items-center justify-center rounded-xl focus-visible:ring-2 focus-visible:outline-none"
        >
          <ChevronRight className="size-5" aria-hidden />
        </Link>
      ) : (
        <span className="size-10" aria-hidden />
      )}
    </div>
  );

  const nav = (
    <nav aria-label={t("title")} className="glass-inset inline-flex rounded-full p-1">
      {tabs.map((k) => (
        <Link
          key={k}
          href={qs(k, month)}
          aria-current={k === tab ? "page" : undefined}
          className={cn(
            "focus-visible:ring-brand-600 inline-flex h-9 min-w-24 items-center justify-center rounded-full px-4 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
            k === tab ? "bg-brand-900 text-white shadow" : "text-ink-soft hover:text-brand-900",
          )}
        >
          {t(`tabs.${k}`)}
        </Link>
      ))}
    </nav>
  );

  const header = (
    <>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        {nav}
        {tab === "handover" ? null : monthNav}
      </div>
    </>
  );

  if (tab === "handover") {
    const from = typeof sp.from === "string" && UUID.test(sp.from) ? sp.from : undefined;
    const data = await load(() => handoverQuery.run(from ? { fromUserId: from } : {}));
    return (
      <>
        {header}
        <HandoverPanel data={data} today={istDateKey(new Date())} />
      </>
    );
  }

  if (tab === "incentives") {
    const data = await load(() => incentivesQuery.run({ month }));
    return (
      <>
        {header}
        <IncentivesPanel data={data} month={month} today={istDateKey(new Date())} />
      </>
    );
  }

  const board = await load(() => teamBoardQuery.run({ month }));
  const tt = board.totals;
  return (
    <>
      {header}
      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <KpiCard
          label={t("metric.visits")}
          value={tt.visits}
          icon={CalendarCheck2}
          hint={tt.target.visits ? t("teamTarget", { n: tt.target.visits }) : undefined}
        />
        <KpiCard
          label={t("metric.bookings")}
          value={tt.bookings}
          icon={Handshake}
          hint={tt.target.bookings ? t("teamTarget", { n: tt.target.bookings }) : undefined}
        />
        <KpiCard
          label={t("metric.value")}
          value={formatINR(tt.valuePaise)}
          icon={IndianRupee}
          hint={
            tt.target.valuePaise > 0n
              ? t("teamTarget", { n: formatINR(tt.target.valuePaise) })
              : undefined
          }
        />
      </div>
      <TeamBoard data={board} />
    </>
  );
}
