"use client";
import { CalendarCheck2, Clock3, MapPinned } from "lucide-react";
import Link from "next/link";
import { useNow, useTranslations } from "next-intl";
import { EmptyState, SectionTitle } from "@/components/crm/blocks";
import { TaskRow, VisitRow } from "@/components/followups/rows";
import { SlaChip } from "@/components/leads/bits";
import { Card } from "@/components/ui/card";
import type { MyDay } from "@/server/queries/followups";
import { formatDateTime } from "@/lib/format";

/** My day: overdue and due tasks, today's visits, the week ahead, leads waiting for a first call. */
export function Agenda({ day }: { day: MyDay }) {
  const t = useTranslations("today");
  const now = useNow({ updateInterval: 60_000 });
  const nothing = !day.overdue.length && !day.today.length;
  return (
    <section className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-2">
        <div>
          <SectionTitle className="mb-3">{t("agendaTitle")}</SectionTitle>
          {nothing ? (
            <EmptyState
              icon={CalendarCheck2}
              title={t("agendaEmptyTitle")}
              body={t("agendaEmpty")}
            />
          ) : (
            <Card className="p-5" data-testid="agenda">
              {day.overdue.length ? (
                <>
                  <h3 className="text-[13px] font-semibold tracking-wide text-rose-700 uppercase">
                    {t("overdueTitle")} · {day.overdue.length}
                  </h3>
                  <ul className="divide-line mb-3 divide-y">
                    {day.overdue.map((task) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        showLead
                        canManage={day.can.tasks}
                        now={now}
                      />
                    ))}
                  </ul>
                </>
              ) : null}
              {day.today.length ? (
                <>
                  <h3 className="text-[13px] font-semibold tracking-wide text-amber-700 uppercase">
                    {t("todayTitle")} · {day.today.length}
                  </h3>
                  <ul className="divide-line divide-y">
                    {day.today.map((task) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        showLead
                        canManage={day.can.tasks}
                        now={now}
                      />
                    ))}
                  </ul>
                </>
              ) : null}
            </Card>
          )}
        </div>
        <div>
          <SectionTitle className="mb-3">{t("visitsTitle")}</SectionTitle>
          {day.visits.length ? (
            <Card className="px-5 py-2">
              <ul>
                {day.visits.map((v) => (
                  <VisitRow
                    key={v.id}
                    v={v}
                    canManage={day.can.visits}
                    showAgent={false}
                    now={now}
                  />
                ))}
              </ul>
            </Card>
          ) : (
            <p className="text-ink-muted text-[14px]">{t("visitsEmpty")}</p>
          )}
        </div>
      </div>
      <div className="space-y-6">
        <div>
          <SectionTitle className="mb-3">{t("waitingTitle")}</SectionTitle>
          <Card className="p-5">
            {day.waiting.length ? (
              <ul className="space-y-3">
                {day.waiting.map((l) => (
                  <li key={l.id} className="flex items-center justify-between gap-2">
                    <Link
                      href={`/leads/${l.id}`}
                      className="text-ink hover:text-brand-700 -my-2.5 truncate py-2.5 text-[14px] font-medium"
                    >
                      {l.name}
                    </Link>
                    <SlaChip dueAt={l.firstResponseDueAt} respondedAt={null} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-ink-muted flex items-center gap-2 text-[13px]">
                <Clock3 className="text-brand-600 size-4" aria-hidden /> {t("waitingEmpty")}
              </p>
            )}
          </Card>
        </div>
        {day.upcoming.length ? (
          <div>
            <SectionTitle className="mb-3">{t("upcomingTitle")}</SectionTitle>
            <Card className="p-5">
              <ul className="space-y-3">
                {day.upcoming.map((v) => (
                  <li key={v.id} className="flex items-start gap-3">
                    <MapPinned className="mt-0.5 size-4 shrink-0 text-violet-600" aria-hidden />
                    <div className="min-w-0">
                      <Link
                        href={`/leads/${v.leadId}`}
                        className="text-ink hover:text-brand-700 -my-2.5 block truncate py-2.5 text-[14px] font-medium"
                      >
                        {v.leadName}
                      </Link>
                      <p className="text-ink-muted text-[12px]" suppressHydrationWarning>
                        {formatDateTime(v.scheduledAt)}
                        {v.projectName ? ` · ${v.projectName}` : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        ) : null}
      </div>
    </section>
  );
}
