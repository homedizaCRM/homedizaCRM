import { Building2, CalendarCheck2, MapPinned, UserPlus, UsersRound } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { EmptyState, KpiCard, SectionTitle } from "@/components/crm/blocks";
import { ProjectCard } from "@/components/crm/project-card";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can } from "@/server/policy";
import { listMembers, listProjects } from "@/server/queries/firm";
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
  const t = await getTranslations("today");
  const projects = can(ctx, "inventory.read") ? await load(() => listProjects.run({})) : [];
  const members = can(ctx, "user.read") ? await load(() => listMembers.run({})) : [];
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
        <KpiCard label={t("kpi.newLeads")} value="0" icon={UserPlus} />
        <KpiCard label={t("kpi.visits")} value="0" icon={MapPinned} />
        <KpiCard label={t("kpi.projects")} value={projects.length} icon={Building2} />
        <KpiCard label={t("kpi.members")} value={members.length || "—"} icon={UsersRound} />
      </section>

      <section className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-1">
          <SectionTitle className="mb-3">{t("agendaTitle")}</SectionTitle>
          <EmptyState icon={CalendarCheck2} title={t("agendaEmptyTitle")} body={t("agendaEmpty")} />
        </div>
        <div className="lg:col-span-2">
          <SectionTitle className="mb-3">{t("projectsTitle")}</SectionTitle>
          <div className="grid gap-4 sm:grid-cols-2">
            {projects.slice(0, 4).map((p) => (
              <ProjectCard key={p.id} p={p} href={`/inventory/projects/${p.id}`} />
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
