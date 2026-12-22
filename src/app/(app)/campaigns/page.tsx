import { Megaphone, Plus } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ChannelLabel, CampaignStatusChip, AdsPanel } from "@/components/campaigns/campaigns";
import { EmptyState, KpiCard, PageHeader } from "@/components/crm/blocks";
import { buttonVariants } from "@/components/ui/button";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can, canSeeAdRoi } from "@/server/policy";
import { adRoiQuery, campaignsPageQuery } from "@/server/queries/campaigns";
import { costPer, returnMultiple } from "@/lib/campaigns";
import { cn } from "@/lib/cn";
import { formatDate, formatINR, istDateKey } from "@/lib/format";
import { prevMonth } from "@/lib/targets";

export const metadata = { title: "Campaigns" };

type SP = Record<string, string | string[] | undefined>;
const PERIODS = ["this", "last", "quarter", "fy"] as const;
type Period = (typeof PERIODS)[number];

function periodRange(p: Period, current: string): { from: string; to: string } {
  if (p === "last") return { from: prevMonth(current), to: prevMonth(current) };
  if (p === "quarter") return { from: prevMonth(prevMonth(current)), to: current };
  if (p === "fy") {
    const [y, m] = current.split("-").map(Number) as [number, number];
    return { from: `${m >= 4 ? y : y - 1}-04`, to: current };
  }
  return { from: current, to: current };
}

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const ctx = await load(() => getTenantContext());
  const t = await getTranslations("campaigns");
  const tabs = [
    ...(can(ctx, "campaign.manage") ? (["campaigns"] as const) : []),
    ...(can(ctx, "adspend.manage") || canSeeAdRoi(ctx) ? (["ads"] as const) : []),
  ];
  const tab = tabs.find((x) => x === sp.tab) ?? tabs[0] ?? "campaigns";
  const period = PERIODS.find((x) => x === sp.period) ?? "this";
  const current = istDateKey(new Date()).slice(0, 7);

  const tabLink = (k: string, extra: Record<string, string> = {}) =>
    `/campaigns?${new URLSearchParams({ ...(k === tabs[0] ? {} : { tab: k }), ...extra })}`;
  const pill = (active: boolean) =>
    cn(
      "focus-visible:ring-brand-600 inline-flex h-10 min-w-24 shrink-0 items-center justify-center rounded-full px-4 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
      active ? "bg-brand-900 text-white shadow" : "text-ink-soft hover:text-brand-900",
    );

  const header = (
    <>
      <PageHeader
        title={t("title")}
        description={t("subtitle")}
        actions={
          tab === "campaigns" ? (
            <Link href="/campaigns/new" className={buttonVariants()}>
              <Plus aria-hidden /> {t("new")}
            </Link>
          ) : undefined
        }
      />
      {tabs.length > 1 ? (
        <nav
          aria-label={t("title")}
          className="glass-inset mb-5 inline-flex max-w-full overflow-x-auto rounded-full p-1"
        >
          {tabs.map((k) => (
            <Link
              key={k}
              href={tabLink(k)}
              aria-current={k === tab ? "page" : undefined}
              className={pill(k === tab)}
            >
              {t(`tabs.${k}`)}
            </Link>
          ))}
        </nav>
      ) : null}
    </>
  );

  if (tab === "ads") {
    const range = periodRange(period, current);
    const data = await load(() => adRoiQuery.run(range));
    const tot = data.total;
    const ret = tot ? returnMultiple(tot.brokeragePaise, tot.spendPaise) : null;
    const cpl = tot ? costPer(tot.spendPaise, tot.leads) : null;
    return (
      <>
        {header}
        <nav aria-label={t("ads.period")} className="mb-5 flex flex-wrap gap-2">
          {PERIODS.map((p) => (
            <Link
              key={p}
              href={tabLink("ads", p === "this" ? {} : { period: p })}
              aria-current={p === period ? "page" : undefined}
              className={cn(pill(p === period), p !== period && "glass-inset")}
            >
              {t(`ads.periods.${p}`)}
            </Link>
          ))}
        </nav>
        {tot ? (
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label={t("ads.kpiSpend")} value={formatINR(tot.spendPaise)} />
            <KpiCard label={t("ads.kpiLeads")} value={tot.leads} />
            <KpiCard
              label={t("ads.kpiCpl")}
              value={cpl === null ? t("ads.none") : formatINR(cpl)}
            />
            <KpiCard
              label={t("ads.kpiReturn")}
              value={ret ? t("ads.returnValue", { x: ret }) : t("ads.none")}
              hint={t("ads.returnHint")}
            />
          </div>
        ) : null}
        <AdsPanel data={data} month={range.to} />
      </>
    );
  }

  const data = await load(() => campaignsPageQuery.run({}));
  return (
    <>
      {header}
      {!data.campaigns.length ? (
        <EmptyState
          icon={Megaphone}
          title={t("listTitle")}
          body={t("empty")}
          action={
            <Link href="/campaigns/new" className={buttonVariants()}>
              <Plus aria-hidden /> {t("new")}
            </Link>
          }
        />
      ) : (
        <ul className="grid gap-3" data-testid="campaign-list">
          {data.campaigns.map((c) => (
            <li key={c.id}>
              <Link
                href={`/campaigns/${c.id}`}
                data-testid="campaign-row"
                className="glass-shine lift focus-visible:ring-brand-600 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] p-4 focus-visible:ring-2 focus-visible:outline-none sm:p-5"
              >
                <div className="min-w-0">
                  <p className="text-ink text-[15px] font-semibold">{c.name}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
                    <ChannelLabel channel={c.channel} />
                    <span className="text-ink-muted">
                      {c.status === "scheduled" && c.sendOn
                        ? t("sendOnLabel", { date: formatDate(c.sendOn) })
                        : c.startedAt
                          ? t("startedOn", { date: formatDate(c.startedAt) })
                          : t("by", { name: c.createdByName ?? "" })}
                    </span>
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {c.counts.people ? (
                    <span className="text-ink-soft text-[13px] tabular-nums">
                      {t("countsLine", { sent: c.counts.sent, people: c.counts.people })}
                      {c.channel === "whatsapp" && c.counts.read
                        ? ` · ${t("readLine", { read: c.counts.read })}`
                        : ""}
                    </span>
                  ) : null}
                  <CampaignStatusChip status={c.status} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
