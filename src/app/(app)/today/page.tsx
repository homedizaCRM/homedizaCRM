import { AlarmClock, ListTodo, MapPinned, PhoneCall, UserPlus } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { KpiCard, SectionTitle } from "@/components/crm/blocks";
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

function Hero({ date, title, subtitle }: { date: string; title: string; subtitle: string }) {
  return (
    <section className="glass-green relative overflow-hidden rounded-[var(--radius-card)] p-6 text-white sm:p-8">
      <div
        aria-hidden
        className="bg-mint/20 pointer-events-none absolute -top-20 -right-16 size-72 rounded-full blur-3xl"
      />
      <p className="text-mint text-[13px]">{date}</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white sm:text-[30px]">
        {title}
      </h1>
      <p className="mt-1 text-[14px] text-white/75">{subtitle}</p>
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
  const [t, projects, day, board, scores, digest] = await Promise.all([
    getTranslations("today"),
    can(ctx, "inventory.read") ? load(() => listProjects.run({})) : Promise.resolve([]),
    load(() => myDay.run({})),
    // M23: the member's own progress against this month's target.
    can(ctx, "target.read") ? load(() => teamBoardQuery.run({ month })) : Promise.resolve(null),
    // M27: leads to call first, and hot leads that went cold.
    can(ctx, "lead.read") ? load(() => todayScoresQuery.run({})) : Promise.resolve(null),
    // M32: the morning digest card.
    load(() => myDigestQuery.run({})),
  ]);
  // M36: lost leads worth another try.
  const winback = can(ctx, "lead.update") ? (await load(() => winbackCountQuery.run({}))).n : 0;
  // M37: projects whose prices moved or that got new homes, not told to buyers yet.
  const priceNews =
    can(ctx, "lead.update") && can(ctx, "inventory.read")
      ? (await load(() => priceNewsCountQuery.run({}))).n
      : 0;
  const mine = board?.rows.find((r) => r.me && r.target) ?? null;
  const firstName = (ctx.userName || ctx.email).split(/\s+/)[0];
  return (
    <div className="space-y-8">
      <Hero
        date={formatDate(new Date())}
        title={t("greeting", { period: t(`period.${period()}`), name: firstName ?? "" })}
        subtitle={t("subtitle")}
      />

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label={t("kpiTitle")}>
        <KpiCard label={t("kpi.tasks")} value={day.kpi.tasksDue} icon={ListTodo} />
        <KpiCard label={t("kpi.overdue")} value={day.kpi.overdue} icon={AlarmClock} />
        <KpiCard label={t("kpi.visits")} value={day.kpi.visitsToday} icon={MapPinned} />
        <KpiCard
          label={can(ctx, "lead.read") ? t("kpi.newLeads") : t("kpi.calls")}
          value={can(ctx, "lead.read") ? day.kpi.newToday : day.kpi.callsToday}
          icon={can(ctx, "lead.read") ? UserPlus : PhoneCall}
        />
      </section>

      <DigestCard d={digest} />

      <WinbackTodayCard n={winback} />

      <PriceNewsTodayCard n={priceNews} />

      {mine ? <MyMonth row={mine} month={month} /> : null}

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
