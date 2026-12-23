"use client";
import { CircleCheck, HardHat } from "lucide-react";
import { useTranslations } from "next-intl";
import { Card, CardBody } from "@/components/ui/card";
import {
  StageChip,
  StageProgress,
  UpdateCard,
  stageState,
} from "@/components/inventory/construction";
import type { BuyerConstruction } from "@/server/domain/construction";
import { formatDate } from "@/lib/format";

/** M45: the buyer's project (and tower) stages and the site updates the firm shared. */
export function BuyerConstructionCard({
  token,
  c,
  today,
}: {
  token: string;
  c: NonNullable<BuyerConstruction>;
  today: string;
}) {
  const t = useTranslations("construction.buyer");
  const next = c.stages.find((s) => !s.completedOn);
  return (
    <Card data-testid="buyer-construction">
      <CardBody className="space-y-4">
        <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
          <HardHat className="text-brand-600 size-5" aria-hidden /> {t("title")}
        </h2>
        {c.stages.length ? (
          <>
            <StageProgress done={c.progress.done} total={c.progress.total} />
            <ol className="flex flex-wrap gap-1.5" aria-label={t("stages")}>
              {c.stages.map((s, i) => (
                <li
                  key={`${s.name}-${i}`}
                  className={
                    s.completedOn
                      ? "inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[12px] text-emerald-800"
                      : s === next
                        ? "bg-brand-50 text-brand-900 ring-brand-200 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium ring-1"
                        : "glass-inset text-ink-muted inline-flex items-center rounded-full px-2.5 py-1 text-[12px]"
                  }
                  title={
                    s.completedOn
                      ? t("done", { date: formatDate(s.completedOn) })
                      : s.plannedOn
                        ? t("planned", { date: formatDate(s.plannedOn) })
                        : undefined
                  }
                >
                  {s.completedOn ? <CircleCheck className="size-3.5" aria-hidden /> : null}
                  {s.name}
                </li>
              ))}
            </ol>
            {next ? (
              <p className="text-ink-soft flex flex-wrap items-center gap-2 text-[13px]">
                <StageChip state={stageState(next, today)} />
                {next.name}
                {next.plannedOn ? ` · ${t("planned", { date: formatDate(next.plannedOn) })}` : ""}
              </p>
            ) : null}
          </>
        ) : null}
        {c.updates.length ? (
          <div className="space-y-3">
            <h3 className="text-ink text-[15px] font-semibold">{t("updates")}</h3>
            <ul className="grid gap-3 sm:grid-cols-2">
              {c.updates.map((u) => (
                <UpdateCard key={u.id} u={u} photoUrl={(id) => `/b/${token}/file/${id}`} />
              ))}
            </ul>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
