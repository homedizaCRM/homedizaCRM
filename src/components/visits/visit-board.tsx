"use client";
import { MapPinned, Star } from "lucide-react";
import Link from "next/link";
import { useNow, useTranslations } from "next-intl";
import { EmptyState } from "@/components/crm/blocks";
import { StatusChip } from "@/components/crm/status-chip";
import { VisitRow } from "@/components/followups/rows";
import { Card } from "@/components/ui/card";
import type { VisitList } from "@/server/queries/followups";
import { formatDate } from "@/lib/format";
import { istDateKey } from "@/lib/ist";
import { cn } from "@/lib/cn";
import { AutoRefresh } from "@/components/ui/auto-refresh";

const RANGES = ["today", "week", "past"] as const;

/** Visits grouped by day. Range and agent live in the URL, so the view can be shared and reloaded. */
export function VisitBoard({
  data,
  range,
  agentId,
}: {
  data: VisitList;
  range: (typeof RANGES)[number];
  agentId: string | undefined;
}) {
  const t = useTranslations("visits");
  const now = useNow({ updateInterval: 60_000 });
  const href = (r: string, a: string | undefined) => {
    const q = new URLSearchParams({ range: r });
    if (a) q.set("agent", a);
    return `/visits?${q.toString()}`;
  };
  const groups = new Map<string, VisitList["visits"]>();
  for (const v of data.visits) {
    const k = istDateKey(v.scheduledAt);
    groups.set(k, [...(groups.get(k) ?? []), v]);
  }
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <nav className="glass-inset inline-flex shrink-0 rounded-full p-1" aria-label={t("title")}>
          {RANGES.map((r) => (
            <Link
              key={r}
              href={href(r, agentId)}
              aria-current={r === range ? "page" : undefined}
              className={cn(
                "focus-visible:ring-brand-600 rounded-full px-4 py-2 text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:outline-none",
                r === range ? "bg-brand-900 text-white" : "text-ink-soft hover:text-brand-900",
              )}
            >
              {t(`range.${r}`)}
            </Link>
          ))}
        </nav>
        {data.agents.length ? (
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("agent")}>
            {[
              { userId: "", name: t("anyAgent") },
              { userId: "me", name: t("me") },
              ...data.agents,
            ].map((a) => (
              <Link
                key={a.userId || "all"}
                href={href(range, a.userId || undefined)}
                aria-current={(agentId ?? "") === a.userId ? "true" : undefined}
                className={cn(
                  "focus-visible:ring-brand-600 tap-area rounded-full px-3 py-1.5 text-[12px] focus-visible:ring-2 focus-visible:outline-none",
                  (agentId ?? "") === a.userId
                    ? "bg-mint/50 text-brand-900 font-medium"
                    : "glass-inset text-ink-soft hover:text-brand-900",
                )}
              >
                {a.name}
              </Link>
            ))}
          </div>
        ) : null}
      </div>
      {range === "today" ? (
        <>
          <AutoRefresh seconds={30} />
          <LiveBoard live={data.live} />
        </>
      ) : null}
      <div className={cn("flex flex-wrap gap-2 text-[13px]", range === "today" && "hidden")}>
        <StatusChip tone="violet">
          {t("counts.open")} · {data.counts.open}
        </StatusChip>
        <StatusChip tone="sky">
          {t("counts.pickups")} · {data.counts.pickups}
        </StatusChip>
        <StatusChip tone="emerald">
          {t("counts.done")} · {data.counts.done}
        </StatusChip>
      </div>
      {data.visits.length === 0 ? (
        <EmptyState icon={MapPinned} title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        [...groups.entries()].map(([day, visits]) => (
          <section key={day} aria-label={formatDate(visits[0]!.scheduledAt)}>
            <h2 className="text-brand-900 mb-2 text-[15px] font-semibold tracking-tight">
              {formatDate(visits[0]!.scheduledAt)}
            </h2>
            <Card surface="solid" className="px-5 py-1">
              <ul>
                {visits.map((v) => (
                  <VisitRow key={v.id} v={v} canManage={data.can.manage} now={now} />
                ))}
              </ul>
            </Card>
          </section>
        ))
      )}
    </div>
  );
}

const LIVE_TILES = [
  { key: "planned", tone: "bg-violet-500" },
  { key: "on_the_way", tone: "bg-amber-500" },
  { key: "at_site", tone: "bg-emerald-500" },
  { key: "done", tone: "bg-brand-700" },
  { key: "no_show", tone: "bg-rose-500" },
] as const;

/** M31: today's visits as they happen, for managers (and agents, for their own). */
export function LiveBoard({ live }: { live: VisitList["live"] }) {
  const t = useTranslations("visits.live");
  const avg = live.ratings.length
    ? (live.ratings.reduce((a, b) => a + b, 0) / live.ratings.length).toFixed(1)
    : null;
  return (
    <section
      aria-label={t("title")}
      className="glass-shine rounded-[var(--radius-card)] p-4 sm:p-5"
      data-testid="visit-live"
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
        <p className="text-ink-muted text-[12px]">{t("subtitle")}</p>
      </div>
      <dl className="grid grid-cols-3 gap-2 lg:grid-cols-6">
        {LIVE_TILES.map((tile) => (
          <div key={tile.key} className="glass-inset rounded-2xl px-2.5 py-2 sm:px-3 sm:py-2.5">
            <dt className="text-ink-soft flex items-center gap-1.5 text-[12px] whitespace-nowrap">
              <span aria-hidden className={cn("size-2 rounded-full", tile.tone)} />
              {t(tile.key)}
            </dt>
            <dd
              className="text-brand-900 text-[22px] font-semibold tabular-nums"
              data-testid={`live-${tile.key}`}
            >
              {live[tile.key]}
            </dd>
          </div>
        ))}
        <div className="glass-inset rounded-2xl px-2.5 py-2 sm:px-3 sm:py-2.5">
          <dt className="text-ink-soft flex items-center gap-1.5 text-[12px] whitespace-nowrap">
            <Star className="size-3 fill-amber-500 text-amber-500" aria-hidden />
            {t("rated")}
          </dt>
          <dd className="text-brand-900 text-[13px] font-medium">
            {avg ? (
              <>
                <span className="text-[22px] font-semibold tabular-nums">{avg}</span>
                <span className="text-ink-muted ml-1 hidden text-[12px] sm:inline">
                  {t("avg", { avg, n: live.ratings.length })}
                </span>
              </>
            ) : (
              <span className="text-[22px] font-semibold" aria-label={t("noRatings")}>
                –
              </span>
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}
