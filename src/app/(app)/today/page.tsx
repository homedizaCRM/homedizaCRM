import { AlarmClock, ListTodo, MapPinned, PhoneCall, UserPlus } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { KpiCard, SectionTitle } from "@/components/crm/blocks";
import { Agenda } from "@/components/today/agenda";
import { FailedMessages } from "@/components/today/failed-messages";
import { ProjectCard } from "@/components/crm/project-card";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can } from "@/server/policy";
import { listProjects } from "@/server/queries/firm";
import { myDay } from "@/server/queries/followups";
import { formatDate } from "@/lib/format";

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

export default async function TodayPage() {
  const ctx = await load(() => getTenantContext());
  const [t, projects, day] = await Promise.all([
    getTranslations("today"),
    can(ctx, "inventory.read") ? load(() => listProjects.run({})) : Promise.resolve([]),
    load(() => myDay.run({})),
  ]);
  const firstName = (ctx.userName || ctx.email).split(/\s+/)[0];
  return (
    <div className="space-y-8">
      <section className="glass-green relative overflow-hidden rounded-[var(--radius-card)] p-6 text-white sm:p-8">
        <div
          aria-hidden
          className="bg-mint/20 pointer-events-none absolute -top-20 -right-16 size-72 rounded-full blur-3xl"
        />
        <p className="text-mint text-[13px]">{formatDate(new Date())}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white sm:text-[30px]">
          {t("greeting", { period: t(`period.${period()}`), name: firstName ?? "" })}
        </h1>
        <p className="mt-1 text-[14px] text-white/75">{t("subtitle")}</p>
      </section>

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

      <FailedMessages items={day.failed} canRetry={day.can.retry} />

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
