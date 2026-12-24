"use client";
import { Car, Check, MapPin, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import {
  deleteTaskAction,
  revealPickupAction,
  setTaskDoneAction,
  setVisitStatusAction,
} from "@/server/actions/followups";
import { formatDate, formatDateTime, formatTime } from "@/lib/format";
import type { VisitConcern, VisitLike, VisitNextStep, VisitStage } from "@/lib/visit-day";
import type { TaskKind, TaskPriority, VisitInterest, VisitStatus } from "@/lib/followup-options";
import { istDateKey, toIstLocal } from "@/lib/ist";
import { cn } from "@/lib/cn";
import {
  TaskDialog,
  VisitDialog,
  VisitOutcomeDialog,
  type Option,
  type Person,
  type TemplateOption,
} from "./dialogs";
import {
  BuyerRatingLine,
  CheckinNote,
  VisitDayButtons,
  VisitFeedbackLine,
  VisitStageChip,
} from "@/components/visits/visit-day";

export type TaskItem = {
  id: string;
  leadId: string;
  leadName: string;
  title: string;
  kind: TaskKind;
  priority: TaskPriority;
  dueAt: Date;
  assigneeId: string;
  assigneeName: string | null;
};

/** One open task: tick to complete, edit, delete. Overdue in rose, due today in amber. */
export function TaskRow({
  task,
  showLead = false,
  canManage,
  assignees = [],
  now,
}: {
  task: TaskItem;
  showLead?: boolean;
  canManage: boolean;
  assignees?: Person[];
  now: Date;
}) {
  const t = useTranslations("followups.tasks");
  const { run, pending } = useRun();
  const [edit, setEdit] = useState(false);
  const overdue = task.dueAt < now;
  const today = !overdue && istDateKey(task.dueAt) === istDateKey(now);
  return (
    <li className="flex items-start gap-3 py-2.5" data-testid="task-row">
      <button
        type="button"
        disabled={!canManage || pending}
        onClick={() => run(() => setTaskDoneAction({ taskId: task.id, done: true }))}
        aria-label={t("markDone", { title: task.title })}
        className="border-brand-200 hover:border-brand-600 hover:bg-brand-50 focus-visible:ring-brand-600 tap-area mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors focus-visible:ring-2 focus-visible:outline-none"
      >
        <Check className="text-brand-600 size-3.5 opacity-0 hover:opacity-100" aria-hidden />
      </button>
      <div className="min-w-0 flex-1">
        <p className="text-ink text-[14px] leading-snug font-medium">
          {task.title}
          {task.priority === "high" ? (
            <span className="ml-1.5 align-middle">
              <StatusChip tone="orange" dot={false}>
                {t("high")}
              </StatusChip>
            </span>
          ) : null}
        </p>
        <p className="text-ink-muted mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px]">
          <span
            suppressHydrationWarning
            className={cn(overdue && "font-medium text-rose-700", today && "text-amber-700")}
          >
            {overdue ? `${t("overdue")} · ` : ""}
            {t("dueAt", { when: today ? formatTime(task.dueAt) : formatDateTime(task.dueAt) })}
          </span>
          <span>· {t(`kinds.${task.kind}`)}</span>
          {showLead ? (
            <Link
              href={`/leads/${task.leadId}`}
              className="tap-area text-brand-700 hover:underline"
            >
              · {task.leadName}
            </Link>
          ) : task.assigneeName ? (
            <span>· {task.assigneeName}</span>
          ) : null}
        </p>
      </div>
      {canManage && !showLead ? (
        <div className="flex shrink-0">
          <Button
            size="icon"
            variant="ghost"
            aria-label={t("edit")}
            onClick={() => setEdit(true)}
            className="size-9"
          >
            <Pencil aria-hidden />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={t("delete")}
            className="size-9 text-rose-700"
            disabled={pending}
            onClick={() =>
              confirm(t("deleteConfirm")) && run(() => deleteTaskAction({ taskId: task.id }))
            }
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      ) : null}
      {edit ? (
        <TaskDialog
          open={edit}
          onOpenChange={setEdit}
          leadId={task.leadId}
          assignees={assignees}
          initial={{
            id: task.id,
            title: task.title,
            kind: task.kind,
            priority: task.priority,
            dueAt: toIstLocal(task.dueAt),
            assigneeId: task.assigneeId,
          }}
        />
      ) : null}
    </li>
  );
}

export type VisitItem = {
  id: string;
  leadId: string;
  leadName: string;
  projectId: string | null;
  projectName: string | null;
  agentId: string;
  agentName: string | null;
  scheduledAt: Date;
  durationMinutes: number;
  status: VisitStatus;
  pickup: boolean;
  hasPickupAddress: boolean;
  pickupAt: Date | null;
  pickupNote: string | null;
  interest: VisitInterest | null;
  rating: number | null;
  /** M31 visit day (absent where a list does not load them). */
  mine?: boolean;
  stage?: VisitStage | null;
  arrivedAt?: Date | null;
  checkinDistanceM?: number | null;
  checkinNoLocation?: boolean;
  liked?: VisitLike[];
  concerns?: VisitConcern[];
  nextStep?: VisitNextStep | null;
  buyerRating?: number | null;
  buyerComment?: string | null;
  ratingOpen?: boolean;
};

export const VISIT_TONE: Record<VisitStatus, ChipTone> = {
  scheduled: "violet",
  confirmed: "sky",
  done: "emerald",
  no_show: "rose",
  cancelled: "neutral",
};

const INTEREST_TONE: Record<VisitInterest, ChipTone> = {
  hot: "orange",
  warm: "amber",
  cold: "sky",
  not_interested: "rose",
};

/** A visit card: time, buyer, project, pickup, status and the next actions. */
export function VisitRow({
  v,
  canManage,
  showLead = true,
  showAgent = true,
  now,
  editContext,
  compact = false,
}: {
  v: VisitItem;
  /** Stacked layout for narrow places (the lead page's right rail). */
  compact?: boolean;
  canManage: boolean;
  showLead?: boolean;
  showAgent?: boolean;
  now: Date;
  editContext?: { projects: Option[]; agents: Person[]; templates: TemplateOption[] };
}) {
  const t = useTranslations("visits");
  const { run, pending, error } = useRun();
  const [address, setAddress] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<"done" | "no_show" | "cancelled" | null>(null);
  const [edit, setEdit] = useState(false);
  const open = v.status === "scheduled" || v.status === "confirmed";
  const happened = v.scheduledAt <= now;
  /** M31: on my way and check-in work within 12 hours of the visit (lists that load the stage). */
  const dayOf = Math.abs(v.scheduledAt.getTime() - now.getTime()) <= 12 * 3_600_000;
  return (
    <li
      className={cn(
        "border-line flex flex-col gap-3 border-b py-3 last:border-0",
        !compact && "sm:flex-row sm:items-start",
      )}
      data-testid="visit-row"
    >
      <div className={cn("w-full shrink-0", compact ? "flex items-baseline gap-2" : "sm:w-28")}>
        <p className="text-brand-900 text-[15px] font-semibold tabular-nums">
          {formatTime(v.scheduledAt)}
        </p>
        <p className="text-ink-muted text-[12px]">{formatDate(v.scheduledAt)}</p>
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          {showLead ? (
            <Link
              href={`/leads/${v.leadId}`}
              className="tap-area text-ink hover:text-brand-700 text-[15px] font-medium"
            >
              {v.leadName}
            </Link>
          ) : null}
          <StatusChip tone={VISIT_TONE[v.status]}>{t(`status.${v.status}`)}</StatusChip>
          {open && v.stage ? <VisitStageChip stage={v.stage} /> : null}
          {v.interest ? (
            <StatusChip tone={INTEREST_TONE[v.interest]} dot={false}>
              {t(`interest.${v.interest}`)}
            </StatusChip>
          ) : null}
        </div>
        <p className="text-ink-soft flex flex-wrap items-center gap-x-2 text-[13px]">
          <span className="inline-flex items-center gap-1">
            <MapPin className="text-brand-600 size-3.5" aria-hidden />
            {v.projectName ?? "—"}
          </span>
          <span className="text-ink-muted">· {t("duration", { min: v.durationMinutes })}</span>
          {showAgent && v.agentName ? (
            <span className="text-ink-muted">· {v.agentName}</span>
          ) : null}
          {v.rating ? (
            <span className="text-ink-muted">· {t("rating", { n: v.rating })}</span>
          ) : null}
          <CheckinNote v={v} />
        </p>
        {v.status === "done" ? (
          <>
            <VisitFeedbackLine v={v} />
            <BuyerRatingLine v={v} canManage={canManage} />
          </>
        ) : null}
        {v.pickup ? (
          <div className="text-ink-soft text-[13px]">
            <p className="inline-flex items-center gap-1">
              <Car className="text-brand-600 size-3.5" aria-hidden />
              {v.pickupAt ? t("pickupAt", { time: formatTime(v.pickupAt) }) : t("pickup")}
              {v.pickupNote ? <span className="text-ink-muted">· {v.pickupNote}</span> : null}
            </p>
            {address ? (
              <p className="text-ink mt-0.5">{address}</p>
            ) : v.hasPickupAddress ? (
              <button
                type="button"
                className="text-brand-700 focus-visible:ring-brand-600 tap-area ml-1 rounded text-[12px] underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:outline-none"
                onClick={async () => {
                  const r = await revealPickupAction({ visitId: v.id });
                  if (r.ok) setAddress(r.data.address);
                }}
              >
                {t("showAddress")}
              </button>
            ) : (
              <span className="text-ink-muted ml-1 text-[12px]">{t("noAddress")}</span>
            )}
          </div>
        ) : null}
        {error ? <p className="text-[12px] text-rose-700">{error}</p> : null}
      </div>
      {canManage && open ? (
        <div className={cn("flex flex-wrap gap-2", !compact && "sm:justify-end")}>
          {dayOf && v.mine && v.stage !== "at_site" && v.stage !== undefined ? (
            <VisitDayButtons v={v} />
          ) : null}
          {happened || v.stage === "at_site" ? (
            <>
              <Button onClick={() => setOutcome("done")} data-testid="visit-finish">
                {v.stage === "at_site" ? t("finish") : t("complete")}
              </Button>
              <Button variant="secondary" onClick={() => setOutcome("no_show")}>
                {t("noShow")}
              </Button>
            </>
          ) : v.status === "scheduled" ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={pending}
              onClick={() =>
                run(() => setVisitStatusAction({ visitId: v.id, outcome: { status: "confirmed" } }))
              }
            >
              {t("confirm")}
            </Button>
          ) : null}
          {editContext ? (
            <Button variant="ghost" onClick={() => setEdit(true)}>
              {t("reschedule")}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            className="text-rose-700"
            onClick={() => setOutcome("cancelled")}
          >
            {t("cancel")}
          </Button>
        </div>
      ) : null}
      {outcome ? (
        <VisitOutcomeDialog
          open={!!outcome}
          onOpenChange={(o) => !o && setOutcome(null)}
          visitId={v.id}
          mode={outcome}
        />
      ) : null}
      {edit && editContext ? (
        <VisitDialog
          open={edit}
          onOpenChange={setEdit}
          leadId={v.leadId}
          projects={editContext.projects}
          agents={editContext.agents}
          templates={[]}
          canConfirm={false}
          initial={{
            id: v.id,
            scheduledAt: toIstLocal(v.scheduledAt),
            durationMinutes: v.durationMinutes,
            projectId: v.projectId ?? "",
            agentId: v.agentId,
            pickup: v.pickup,
            pickupAddress: "",
            pickupAt: v.pickupAt ? toIstLocal(v.pickupAt) : "",
            pickupNote: v.pickupNote ?? "",
            hasSavedAddress: v.hasPickupAddress,
          }}
        />
      ) : null}
    </li>
  );
}
