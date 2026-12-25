import {
  AlarmClock,
  ListTodo,
  MapPinned,
  PhoneCall,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import { getTranslations } from "next-intl/server";
import { SectionTitle } from "@/components/crm/blocks";
import { cn } from "@/lib/cn";
import { Agenda } from "@/components/today/agenda";
import { FailedMessages } from "@/components/today/failed-messages";
import { ProjectCard } from "@/components/crm/project-card";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can, isPartnerOnly } from "@/server/policy";
import { partnerHome } from "@/server/queries/channel-partners";
import { PartnerHomeView } from "@/components/channel/channel-partners";
import { listProjects } from "@/server/queries/firm";
import { myDay } from "@/server/queries/followups";
import { teamBoardQuery } from "@/server/queries/targets";
import { todayScoresQuery } from "@/server/queries/lead-scores";
import { TodayScores } from "@/components/scores/score";
import { MyMonth } from "@/components/team/team";
import { thisMonth } from "@/server/domain/targets";
import { formatDate } from "@/lib/format";
import { DigestCard } from "@/components/today/digest";
import { myDigestQuery } from "@/server/queries/digest";
import { winbackCountQuery } from "@/server/queries/winback";
import { WinbackTodayCard } from "@/components/winback/winback";
import { PriceNewsTodayCard } from "@/components/price-news/price-news";
import { priceNewsCountQuery } from "@/server/queries/price-news";

export const metadata = { title: "Today" };

function period(): "morning" | "afternoon" | "evening" {
  const h = Number(
    new Intl.DateTimeFormat("en-IN", {
      hour: "numeric",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }).format(new Date()),
  );
  return h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
}

function Hero({
  date,
  title,
  subtitle,
  stats,
  aside,
}: {
  date: string;
  title: string;
  subtitle: string;
  stats?: { key: string; label: string; value: number; icon: LucideIcon; alert?: boolean }[];
  aside?: React.ReactNode;
}) {
  return (
    <section
      className="glass-dark relative overflow-hidden rounded-[var(--radius-card)] p-6 text-white shadow-[0_18px_44px_-24px_rgba(4,28,24,.5)] sm:p-8"
      data-testid="today-hero"
    >
      <div
        aria-hidden
        className="bg-mint/20 pointer-events-none absolute -top-20 -right-16 size-72 rounded-full blur-3xl"
      />
      <div
        className={cn(
          "relative grid gap-6",
          aside ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)] lg:items-start" : undefined,
        )}
      >
        <div className="min-w-0">
          <p className="text-mint text-[13px]">{date}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white sm:text-[30px]">
            {title}
          </h1>
          <p className="mt-1 text-[14px] text-white/75">{subtitle}</p>
          {stats ? (
            <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {stats.map((s) => (
                <div
                  key={s.key}
                  className="rounded-2xl border border-white/10 bg-white/5 p-3"
                  data-testid={`today-stat-${s.key}`}
                >
                  <dt className="flex items-center gap-1.5 text-[12px] text-white/70">
                    <s.icon
                      className={cn("size-3.5", s.alert ? "text-rose-200" : "text-mint")}
                      aria-hidden
                    />
                    {s.label}
                  </dt>
                  <dd
                    className={cn(
                      "mt-1 text-[26px] leading-none font-semibold tabular-nums",
                      s.alert ? "text-rose-200" : "text-white",
                    )}
                  >
                    {s.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
        {aside ? <div className="min-w-0">{aside}</div> : null}
      </div>
    </section>
  );
}

export default async function TodayPage() {
  const ctx = await load(() => getTenantContext());
  // M19: outside channel partners get their own home: their buyers and payouts.
  if (isPartnerOnly(ctx)) {
    const [t, home] = await Promise.all([
      getTranslations("today"),
      load(() => partnerHome.run({})),
    ]);
    const firstName = (ctx.userName || ctx.email).split(/\s+/)[0];
    return (
      <div className="space-y-8">
        <Hero
          date={formatDate(new Date())}
          title={t("greeting", { period: t(`period.${period()}`), name: firstName ?? "" })}
          subtitle={home.profile.firmName ?? t("partnerSubtitle")}
        />
        <PartnerHomeView home={home} />
      </div>
    );
  }
  const month = thisMonth();
  // Everything at once: each read runs on its own connection, so the page waits for the slowest
  // one, not for all of them in turn.
  const [t, projects, day, board, scores, digest, winback, priceNews] = await Promise.all([
    getTranslations("today"),
    can(ctx, "inventory.read") ? load(() => listProjects.run({})) : Promise.resolve([]),
    load(() => myDay.run({})),
    // M23: the member's own progress against this month's target.
    can(ctx, "target.read") ? load(() => teamBoardQuery.run({ month })) : Promise.resolve(null),
    // M27: leads to call first, and hot leads that went cold.
    can(ctx, "lead.read") ? load(() => todayScoresQuery.run({})) : Promise.resolve(null),
    // M32: the morning digest card.
    load(() => myDigestQuery.run({})),
    // M36: lost leads worth another try.
    can(ctx, "lead.update")
      ? load(() => winbackCountQuery.run({})).then((r) => r.n)
      : Promise.resolve(0),
    // M37: projects whose prices moved or that got new homes, not told to buyers yet.
    can(ctx, "lead.update") && can(ctx, "inventory.read")
      ? load(() => priceNewsCountQuery.run({})).then((r) => r.n)
      : Promise.resolve(0),
  ]);
  const mine = board?.rows.find((r) => r.me && r.target) ?? null;
  const firstName = (ctx.userName || ctx.email).split(/\s+/)[0];
  return (
    <div className="space-y-8">
      <Hero
        date={formatDate(new Date())}
        title={t("greeting", { period: t(`period.${period()}`), name: firstName ?? "" })}
        subtitle={t("subtitle")}
        stats={[
          { key: "tasks", label: t("kpi.tasks"), value: day.kpi.tasksDue, icon: ListTodo },
          {
            key: "overdue",
            label: t("kpi.overdue"),
            value: day.kpi.overdue,
            icon: AlarmClock,
            alert: day.kpi.overdue > 0,
          },
          { key: "visits", label: t("kpi.visits"), value: day.kpi.visitsToday, icon: MapPinned },
          can(ctx, "lead.read")
            ? { key: "leads", label: t("kpi.newLeads"), value: day.kpi.newToday, icon: UserPlus }
            : { key: "calls", label: t("kpi.calls"), value: day.kpi.callsToday, icon: PhoneCall },
        ]}
        aside={mine ? <MyMonth row={mine} month={month} onDark /> : undefined}
      />

      <DigestCard d={digest} />

      <WinbackTodayCard n={winback} />

      <PriceNewsTodayCard n={priceNews} />

      <FailedMessages items={day.failed} canRetry={day.can.retry} />

      {scores ? <TodayScores data={scores} /> : null}

      <Agenda day={day} />

      {projects.length ? (
        <section>
          <SectionTitle className="mb-3">{t("projectsTitle")}</SectionTitle>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {projects.slice(0, 4).map((p) => (
              <ProjectCard key={p.id} p={p} href={`/inventory/projects/${p.id}`} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
