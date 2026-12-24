"use client";
import {
  ArrowDown,
  BellRing,
  CheckSquare,
  FlaskConical,
  MessageCircle,
  Milestone,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UserRoundCheck,
  Workflow,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { EmptyState } from "@/components/crm/blocks";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn } from "@/lib/cn";
import { TASK_KINDS, TASK_PRIORITIES } from "@/lib/followup-options";
import { formatDateTime } from "@/lib/format";
import { LEAD_SOURCES } from "@/lib/lead-options";
import {
  delayParts,
  DUE_IN_DAYS,
  IDLE_DAYS,
  MAX_STEPS,
  NOTIFY_TARGETS,
  OVERDUE_HOURS,
  UNIT_MINUTES,
  WORKFLOW_ACTIONS,
  WORKFLOW_TRIGGERS,
  type RunStatus,
  type StepOutcome,
  type WorkflowActionKind,
  type WorkflowConditions,
  type WorkflowStep,
  type WorkflowTrigger,
} from "@/lib/workflows";
import {
  createWorkflowAction,
  deleteWorkflowAction,
  setWorkflowEnabledAction,
  testWorkflowAction,
  updateWorkflowAction,
} from "@/server/actions/workflows";
import { commandSearch } from "@/server/actions/search";
import type { WorkflowDetail, WorkflowList } from "@/server/queries/workflows";

type Options = Pick<WorkflowList, "stages" | "templates" | "members">;
type Rule = {
  id?: string;
  name: string;
  trigger: WorkflowTrigger;
  conditions: WorkflowConditions;
  steps: WorkflowStep[];
  stopWhenClosed: boolean;
};

const STEP_ICON: Record<WorkflowActionKind, typeof BellRing> = {
  task: CheckSquare,
  whatsapp: MessageCircle,
  notify: BellRing,
  assign: UserRoundCheck,
  stage: Milestone,
};

// ---- Plain-words summaries -------------------------------------------------------------------------

function useWords() {
  const t = useTranslations("workflows");
  const wait = (m: number) => {
    if (m === 0) return t("wait.now");
    const p = delayParts(m);
    return t(`wait.${p.unit}`, { n: p.n });
  };
  const when = (r: Pick<Rule, "trigger" | "conditions">, o: Options) => {
    if (r.trigger === "stage_changed") {
      const s = o.stages.find((x) => x.id === r.conditions.stageId);
      return s ? t("when.stageTo", { stage: s.name }) : t("when.stage_changed");
    }
    if (r.trigger === "lead_idle")
      return t("when.idleFor", { n: r.conditions.idleDays ?? IDLE_DAYS.default });
    if (r.trigger === "task_overdue")
      return t("when.overdueBy", { n: r.conditions.overdueHours ?? OVERDUE_HOURS.default });
    if (r.trigger === "payment_due")
      return t("when.dueIn", { n: r.conditions.dueInDays ?? DUE_IN_DAYS.default });
    if (r.trigger === "lead_created" && r.conditions.sources?.length)
      return t("when.createdFrom", {
        sources: r.conditions.sources.map((s) => t(`sources.${s}`)).join(", "),
      });
    return t(`when.${r.trigger}`);
  };
  const what = (s: WorkflowStep, o: Options) => {
    if (s.kind === "task") return t("what.task", { title: s.title });
    if (s.kind === "whatsapp")
      return t("what.whatsapp", {
        template: o.templates.find((x) => x.id === s.templateId)?.label ?? t("templateOff"),
      });
    if (s.kind === "assign")
      return t("what.assign", {
        name: o.members.find((m) => m.id === s.userId)?.name ?? t("what.someone"),
      });
    if (s.kind === "stage")
      return t("what.stage", {
        stage: o.stages.find((x) => x.id === s.stageId)?.name ?? t("what.missingStage"),
      });
    return t(`what.notify_${s.to}`, { text: s.text });
  };
  return { wait, when, what };
}

function StepList({ steps, o }: { steps: WorkflowStep[]; o: Options }) {
  const w = useWords();
  return (
    <ol className="space-y-2">
      {steps.map((s, i) => {
        const Icon = STEP_ICON[s.kind];
        return (
          <li key={i} className="flex items-start gap-2 text-[13px]">
            <span className="bg-brand-50 text-brand-800 mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full">
              <Icon className="size-3.5" aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="text-ink-muted">{w.wait(s.delayMinutes)}</span>{" "}
              <span className="text-ink">{w.what(s, o)}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function EnabledSwitch({ id, enabled, name }: { id: string; enabled: boolean; name: string }) {
  const t = useTranslations("workflows");
  const { run, pending, error } = useRun();
  return (
    <span className="inline-flex items-center gap-2">
      <Switch
        checked={enabled}
        disabled={pending}
        aria-label={t("toggle", { name })}
        onCheckedChange={(v) => run(() => setWorkflowEnabledAction({ id, enabled: v }))}
      />
      <span className={cn("text-[13px]", enabled ? "text-brand-800" : "text-ink-muted")}>
        {enabled ? t("on") : t("off")}
      </span>
      {error ? <span className="text-[12px] text-rose-700">{error}</span> : null}
    </span>
  );
}

// ---- Starter rules ---------------------------------------------------------------------------------

function starters(o: Options, t: (k: string) => string): (Rule & { key: string })[] {
  const tpl = o.templates[0]?.id;
  return [
    {
      key: "fast",
      name: t("starters.fast.name"),
      trigger: "lead_created",
      conditions: { sources: [] },
      stopWhenClosed: true,
      steps: [
        {
          kind: "task",
          delayMinutes: 0,
          title: t("starters.fast.task"),
          taskKind: "call",
          priority: "high",
          dueInHours: 1,
        },
        { kind: "notify", delayMinutes: 1440, to: "lead_owner", text: t("starters.fast.check") },
      ],
    },
    {
      key: "visit",
      name: t("starters.visit.name"),
      trigger: "visit_done",
      conditions: {},
      stopWhenClosed: true,
      steps: [
        ...(tpl ? [{ kind: "whatsapp" as const, delayMinutes: 60, templateId: tpl }] : []),
        {
          kind: "task",
          delayMinutes: 1440,
          title: t("starters.visit.task"),
          taskKind: "follow_up",
          priority: "normal",
          dueInHours: 4,
        },
      ],
    },
    {
      key: "noShow",
      name: t("starters.noShow.name"),
      trigger: "visit_no_show",
      conditions: {},
      stopWhenClosed: true,
      steps: [
        {
          kind: "task",
          delayMinutes: 0,
          title: t("starters.noShow.task"),
          taskKind: "call",
          priority: "high",
          dueInHours: 2,
        },
      ],
    },
    {
      key: "booking",
      name: t("starters.booking.name"),
      trigger: "booking_created",
      conditions: {},
      stopWhenClosed: false,
      steps: [
        { kind: "notify", delayMinutes: 0, to: "managers", text: t("starters.booking.notify") },
        {
          kind: "task",
          delayMinutes: 7 * 1440,
          title: t("starters.booking.task"),
          taskKind: "documents",
          priority: "normal",
          dueInHours: 24,
        },
      ],
    },
    {
      key: "quiet",
      name: t("starters.quiet.name"),
      trigger: "lead_idle",
      conditions: { idleDays: 7 },
      stopWhenClosed: true,
      steps: [
        {
          kind: "task",
          delayMinutes: 0,
          title: t("starters.quiet.task"),
          taskKind: "call",
          priority: "normal",
          dueInHours: 24,
        },
        {
          kind: "notify",
          delayMinutes: 3 * 1440,
          to: "managers",
          text: t("starters.quiet.notify"),
        },
      ],
    },
    {
      key: "overdue",
      name: t("starters.overdue.name"),
      trigger: "task_overdue",
      conditions: { overdueHours: 4 },
      stopWhenClosed: true,
      steps: [
        { kind: "notify", delayMinutes: 0, to: "lead_owner", text: t("starters.overdue.notify") },
      ],
    },
    {
      key: "instalment",
      name: t("starters.instalment.name"),
      trigger: "payment_due",
      conditions: { dueInDays: 3 },
      stopWhenClosed: false,
      steps: [
        {
          kind: "task",
          delayMinutes: 0,
          title: t("starters.instalment.task"),
          taskKind: "call",
          priority: "normal",
          dueInHours: 24,
        },
      ],
    },
  ];
}

// ---- Settings → Workflows --------------------------------------------------------------------------

export function WorkflowsPanel({ data }: { data: WorkflowList }) {
  const t = useTranslations("workflows");
  const w = useWords();
  const [editing, setEditing] = useState<Rule | null>(null);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="text-ink text-xl font-semibold tracking-tight">{t("title")}</h2>
          <p className="text-ink-soft mt-1 text-[14px]">{t("intro")}</p>
        </div>
        <Button
          onClick={() =>
            setEditing({
              name: "",
              trigger: "lead_created",
              conditions: { sources: [] },
              stopWhenClosed: true,
              steps: [
                { kind: "notify", delayMinutes: 0, to: "lead_owner", text: "" } as WorkflowStep,
              ],
            })
          }
        >
          <Plus aria-hidden /> {t("add")}
        </Button>
      </div>

      <section aria-labelledby="wf-starters">
        <h3 id="wf-starters" className="text-ink mb-2 text-[15px] font-semibold">
          {t("startersTitle")}
        </h3>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {starters(data, t).map((s) => (
            <li key={s.key} className="glass-shine flex flex-col rounded-[var(--radius-card)] p-4">
              <p className="text-ink flex items-center gap-1.5 text-[14px] font-semibold">
                <Sparkles className="text-brand-600 size-4" aria-hidden /> {s.name}
              </p>
              <p className="text-ink-muted mt-1 text-[12px]">{w.when(s, data)}</p>
              <div className="mt-3 flex-1">
                <StepList steps={s.steps} o={data} />
              </div>
              <Button
                size="sm"
                variant="secondary"
                className="mt-3 self-start"
                onClick={() => setEditing(s)}
                aria-label={t("useStarter", { name: s.name })}
              >
                {t("use")}
              </Button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="wf-mine" className="space-y-3">
        <h3 id="wf-mine" className="text-ink text-[15px] font-semibold">
          {t("mine")}
        </h3>
        {!data.rows.length ? (
          <EmptyState icon={Workflow} title={t("emptyTitle")} body={t("emptyBody")} />
        ) : (
          <ul className="grid gap-3 lg:grid-cols-2">
            {data.rows.map((r) => (
              <li key={r.id} data-testid="workflow-row">
                <Card className="p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        href={`/settings/workflows/${r.id}`}
                        className="tap-area text-brand-900 text-[15px] font-semibold hover:underline"
                      >
                        {r.name}
                      </Link>
                      <p className="text-ink-muted text-[12px]">{w.when(r, data)}</p>
                    </div>
                    <EnabledSwitch id={r.id} enabled={r.enabled} name={r.name} />
                  </div>
                  <div className="mt-3">
                    <StepList steps={r.steps} o={data} />
                  </div>
                  <p className="text-ink-muted mt-3 text-[12px]">
                    {t("counts", { waiting: r.waiting, done: r.finished30 })}
                  </p>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
      {editing ? <WorkflowDialog rule={editing} o={data} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

// ---- Builder ---------------------------------------------------------------------------------------

type DelayUnit = keyof typeof UNIT_MINUTES;
type StepDraft = {
  kind: WorkflowActionKind;
  n: string;
  unit: DelayUnit;
  title: string;
  taskKind: string;
  priority: string;
  dueInHours: string;
  templateId: string;
  to: string;
  text: string;
  userId: string;
  stageId: string;
};

const toDraft = (s: WorkflowStep): StepDraft => {
  const p = delayParts(s.delayMinutes);
  return {
    kind: s.kind,
    n: String(p.n),
    unit: s.delayMinutes === 0 ? "hours" : p.unit,
    title: s.kind === "task" ? s.title : "",
    taskKind: s.kind === "task" ? s.taskKind : "follow_up",
    priority: s.kind === "task" ? s.priority : "normal",
    dueInHours: s.kind === "task" ? String(s.dueInHours) : "4",
    templateId: s.kind === "whatsapp" ? s.templateId : "",
    to: s.kind === "notify" ? s.to : "lead_owner",
    text: s.kind === "notify" ? s.text : "",
    userId: s.kind === "assign" ? s.userId : "",
    stageId: s.kind === "stage" ? s.stageId : "",
  };
};

const fromDraft = (d: StepDraft) => {
  const delayMinutes = Math.max(0, Math.round(Number(d.n) || 0)) * UNIT_MINUTES[d.unit];
  if (d.kind === "task")
    return {
      kind: "task" as const,
      delayMinutes,
      title: d.title,
      taskKind: TASK_KINDS.find((k) => k === d.taskKind) ?? "follow_up",
      priority: TASK_PRIORITIES.find((k) => k === d.priority) ?? "normal",
      dueInHours: Number(d.dueInHours) || 0,
    };
  if (d.kind === "whatsapp")
    return { kind: "whatsapp" as const, delayMinutes, templateId: d.templateId };
  if (d.kind === "assign") return { kind: "assign" as const, delayMinutes, userId: d.userId };
  if (d.kind === "stage") return { kind: "stage" as const, delayMinutes, stageId: d.stageId };
  return {
    kind: "notify" as const,
    delayMinutes,
    to: NOTIFY_TARGETS.find((k) => k === d.to) ?? "lead_owner",
    text: d.text,
  };
};

function WorkflowDialog({ rule, o, onClose }: { rule: Rule; o: Options; onClose: () => void }) {
  const t = useTranslations("workflows");
  const tk = useTranslations("followups.tasks.kinds");
  const router = useRouter();
  const { run, pending, error, fieldErr } = useRun();
  const [name, setName] = useState(rule.name);
  const [trigger, setTrigger] = useState<WorkflowTrigger>(rule.trigger);
  const [stageId, setStageId] = useState(rule.conditions.stageId ?? "");
  const [sources, setSources] = useState<string[]>(rule.conditions.sources ?? []);
  const [idleDays, setIdleDays] = useState(String(rule.conditions.idleDays ?? IDLE_DAYS.default));
  const [overdueHours, setOverdueHours] = useState(
    String(rule.conditions.overdueHours ?? OVERDUE_HOURS.default),
  );
  const [dueInDays, setDueInDays] = useState(
    String(rule.conditions.dueInDays ?? DUE_IN_DAYS.default),
  );
  const [stopWhenClosed, setStop] = useState(rule.stopWhenClosed);
  const [steps, setSteps] = useState<StepDraft[]>(rule.steps.map(toDraft));
  const setStep = (i: number, p: Partial<StepDraft>) =>
    setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const payload = () => ({
    name,
    trigger,
    stageId: trigger === "stage_changed" ? stageId || null : null,
    sources: trigger === "lead_created" ? LEAD_SOURCES.filter((x) => sources.includes(x)) : [],
    ...(trigger === "lead_idle" ? { idleDays: Number(idleDays) } : {}),
    ...(trigger === "task_overdue" ? { overdueHours: Number(overdueHours) } : {}),
    ...(trigger === "payment_due" ? { dueInDays: Number(dueInDays) } : {}),
    stopWhenClosed,
    steps: steps.map(fromDraft),
  });
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={rule.id ? t("form.editTitle") : t("form.title")}
        description={t("form.body")}
        className="sm:max-w-2xl"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const r = rule.id
                ? await updateWorkflowAction({ id: rule.id, ...payload() })
                : await createWorkflowAction(payload());
              if (r.ok && !rule.id) router.push(`/settings/workflows/${r.data.id}`);
              return r;
            }, onClose);
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("form.name")} htmlFor="wf-name" error={fieldErr("name")}>
            <Input
              id="wf-name"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("form.when")} htmlFor="wf-trigger">
              <Select
                id="wf-trigger"
                value={trigger}
                onChange={(e) =>
                  setTrigger(WORKFLOW_TRIGGERS.find((x) => x === e.target.value) ?? "lead_created")
                }
              >
                {WORKFLOW_TRIGGERS.map((x) => (
                  <option key={x} value={x}>
                    {t(`when.${x}`)}
                  </option>
                ))}
              </Select>
            </Field>
            {trigger === "stage_changed" ? (
              <Field label={t("form.stage")} htmlFor="wf-stage" error={fieldErr("stageId")}>
                <Select id="wf-stage" value={stageId} onChange={(e) => setStageId(e.target.value)}>
                  <option value="">{t("form.anyStage")}</option>
                  {o.stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.pipelineName} · {s.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : trigger === "lead_idle" ? (
              <Field
                label={t("form.idleDays")}
                htmlFor="wf-idle"
                error={fieldErr("idleDays")}
                hint={t("form.idleHint")}
              >
                <Input
                  id="wf-idle"
                  type="number"
                  min={IDLE_DAYS.min}
                  max={IDLE_DAYS.max}
                  value={idleDays}
                  onChange={(e) => setIdleDays(e.target.value)}
                />
              </Field>
            ) : trigger === "task_overdue" ? (
              <Field
                label={t("form.overdueHours")}
                htmlFor="wf-overdue"
                error={fieldErr("overdueHours")}
                hint={t("form.overdueHint")}
              >
                <Input
                  id="wf-overdue"
                  type="number"
                  min={OVERDUE_HOURS.min}
                  max={OVERDUE_HOURS.max}
                  value={overdueHours}
                  onChange={(e) => setOverdueHours(e.target.value)}
                />
              </Field>
            ) : trigger === "payment_due" ? (
              <Field
                label={t("form.dueInDays")}
                htmlFor="wf-duein"
                error={fieldErr("dueInDays")}
                hint={t("form.dueInHint")}
              >
                <Input
                  id="wf-duein"
                  type="number"
                  min={DUE_IN_DAYS.min}
                  max={DUE_IN_DAYS.max}
                  value={dueInDays}
                  onChange={(e) => setDueInDays(e.target.value)}
                />
              </Field>
            ) : null}
          </div>
          {trigger === "lead_created" ? (
            <fieldset>
              <legend className="text-ink mb-1.5 text-[13px] font-medium">
                {t("form.sources")}
              </legend>
              <p className="text-ink-muted mb-2 text-[12px]">{t("form.sourcesHint")}</p>
              <div className="flex flex-wrap gap-2">
                {LEAD_SOURCES.map((s) => (
                  <label
                    key={s}
                    className={cn(
                      "focus-within:ring-brand-600 inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border px-3 text-[13px] focus-within:ring-2",
                      sources.includes(s)
                        ? "border-brand-600 bg-brand-50 text-brand-900"
                        : "text-ink-soft border-line bg-white",
                    )}
                  >
                    <input
                      type="checkbox"
                      className="accent-brand-700 size-4"
                      checked={sources.includes(s)}
                      onChange={() =>
                        setSources((x) => (x.includes(s) ? x.filter((y) => y !== s) : [...x, s]))
                      }
                    />
                    {t(`sources.${s}`)}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}

          <fieldset className="space-y-3">
            <legend className="text-ink mb-1 text-[13px] font-medium">{t("form.steps")}</legend>
            {fieldErr("steps") ? (
              <p className="text-[12px] text-rose-700">{fieldErr("steps")}</p>
            ) : null}
            {steps.map((s, i) => (
              <div key={i} className="glass-inset space-y-3 rounded-2xl p-3" data-testid="wf-step">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-ink text-[13px] font-semibold">
                    {t("form.stepN", { n: i + 1 })}
                  </p>
                  {steps.length > 1 ? (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={t("form.removeStep", { n: i + 1 })}
                      onClick={() => setSteps((x) => x.filter((_, j) => j !== i))}
                    >
                      <X aria-hidden />
                    </Button>
                  ) : null}
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field
                    label={i === 0 ? t("form.waitFirst") : t("form.waitThen")}
                    htmlFor={`wf-n-${i}`}
                  >
                    <Input
                      id={`wf-n-${i}`}
                      inputMode="numeric"
                      value={s.n}
                      onChange={(e) => setStep(i, { n: e.target.value })}
                    />
                  </Field>
                  <Field label={t("form.unit")} htmlFor={`wf-u-${i}`}>
                    <Select
                      id={`wf-u-${i}`}
                      value={s.unit}
                      onChange={(e) =>
                        setStep(i, {
                          unit:
                            (["minutes", "hours", "days"] as const).find(
                              (u) => u === e.target.value,
                            ) ?? "hours",
                        })
                      }
                    >
                      <option value="minutes">{t("form.minutes")}</option>
                      <option value="hours">{t("form.hours")}</option>
                      <option value="days">{t("form.days")}</option>
                    </Select>
                  </Field>
                  <Field label={t("form.do")} htmlFor={`wf-k-${i}`}>
                    <Select
                      id={`wf-k-${i}`}
                      value={s.kind}
                      onChange={(e) =>
                        setStep(i, {
                          kind: WORKFLOW_ACTIONS.find((k) => k === e.target.value) ?? "notify",
                        })
                      }
                    >
                      {WORKFLOW_ACTIONS.map((k) => (
                        <option key={k} value={k}>
                          {t(`actions.${k}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                {s.kind === "task" ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field
                      label={t("form.taskTitle")}
                      htmlFor={`wf-tt-${i}`}
                      className="sm:col-span-2"
                    >
                      <Input
                        id={`wf-tt-${i}`}
                        maxLength={200}
                        value={s.title}
                        onChange={(e) => setStep(i, { title: e.target.value })}
                        required
                      />
                    </Field>
                    <Field label={t("form.taskKind")} htmlFor={`wf-tk-${i}`}>
                      <Select
                        id={`wf-tk-${i}`}
                        value={s.taskKind}
                        onChange={(e) => setStep(i, { taskKind: e.target.value })}
                      >
                        {TASK_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {tk(k)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={t("form.dueIn")} htmlFor={`wf-td-${i}`}>
                      <Input
                        id={`wf-td-${i}`}
                        inputMode="numeric"
                        value={s.dueInHours}
                        onChange={(e) => setStep(i, { dueInHours: e.target.value })}
                      />
                    </Field>
                    <label className="text-ink-soft inline-flex h-10 items-center gap-2 text-[13px]">
                      <input
                        type="checkbox"
                        className="accent-brand-700 size-4"
                        checked={s.priority === TASK_PRIORITIES[1]}
                        onChange={(e) =>
                          setStep(i, {
                            priority: e.target.checked ? TASK_PRIORITIES[1] : TASK_PRIORITIES[0],
                          })
                        }
                      />
                      {t("form.urgent")}
                    </label>
                  </div>
                ) : s.kind === "whatsapp" ? (
                  <Field
                    label={t("form.template")}
                    htmlFor={`wf-tp-${i}`}
                    hint={t("form.templateHint")}
                  >
                    <Select
                      id={`wf-tp-${i}`}
                      value={s.templateId}
                      onChange={(e) => setStep(i, { templateId: e.target.value })}
                      required
                    >
                      <option value="">
                        {o.templates.length ? t("form.pickTemplate") : t("form.noTemplates")}
                      </option>
                      {o.templates.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ) : s.kind === "assign" ? (
                  <Field label={t("form.member")} htmlFor={`wf-us-${i}`}>
                    <Select
                      id={`wf-us-${i}`}
                      value={s.userId}
                      onChange={(e) => setStep(i, { userId: e.target.value })}
                      required
                    >
                      <option value="">{t("form.pickMember")}</option>
                      {o.members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ) : s.kind === "stage" ? (
                  <Field
                    label={t("form.stageTo")}
                    htmlFor={`wf-st-${i}`}
                    hint={t("form.stageHint")}
                  >
                    <Select
                      id={`wf-st-${i}`}
                      value={s.stageId}
                      onChange={(e) => setStep(i, { stageId: e.target.value })}
                      required
                    >
                      <option value="">{t("form.pickStage")}</option>
                      {o.stages.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.pipelineName} · {x.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
                    <Field label={t("form.to")} htmlFor={`wf-to-${i}`}>
                      <Select
                        id={`wf-to-${i}`}
                        value={s.to}
                        onChange={(e) => setStep(i, { to: e.target.value })}
                      >
                        {NOTIFY_TARGETS.map((x) => (
                          <option key={x} value={x}>
                            {t(`to.${x}`)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={t("form.text")} htmlFor={`wf-tx-${i}`}>
                      <Input
                        id={`wf-tx-${i}`}
                        maxLength={140}
                        value={s.text}
                        onChange={(e) => setStep(i, { text: e.target.value })}
                        required
                      />
                    </Field>
                  </div>
                )}
                {i < steps.length - 1 ? (
                  <ArrowDown className="text-ink-muted mx-auto size-4" aria-hidden />
                ) : null}
              </div>
            ))}
            {steps.length < MAX_STEPS ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() =>
                  setSteps((x) => [
                    ...x,
                    toDraft({ kind: "notify", delayMinutes: 1440, to: "lead_owner", text: "" }),
                  ])
                }
              >
                <Plus aria-hidden /> {t("form.addStep")}
              </Button>
            ) : null}
          </fieldset>
          <label className="text-ink-soft flex items-start gap-2 text-[13px]">
            <input
              type="checkbox"
              className="accent-brand-700 mt-0.5 size-4"
              checked={stopWhenClosed}
              onChange={(e) => setStop(e.target.checked)}
            />
            {t("form.stopWhenClosed")}
          </label>
          {!rule.id ? <p className="text-ink-muted text-[12px]">{t("form.startsOff")}</p> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("form.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {t("form.save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- One workflow ----------------------------------------------------------------------------------

const RUN_TONE: Record<RunStatus, ChipTone> = {
  waiting: "sky",
  done: "emerald",
  cancelled: "neutral",
  failed: "rose",
};

export function RunStatusChip({ status }: { status: RunStatus }) {
  const t = useTranslations("workflows");
  return <StatusChip tone={RUN_TONE[status]}>{t(`runStatus.${status}`)}</StatusChip>;
}

export function WorkflowView({ d }: { d: WorkflowDetail }) {
  const t = useTranslations("workflows");
  const w = useWords();
  const router = useRouter();
  const [open, setOpen] = useState<"edit" | "delete" | "test" | null>(null);
  const { run, pending, error } = useRun();
  const f = d.workflow;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-ink text-xl font-semibold tracking-tight">{f.name}</h2>
          <p className="text-ink-muted text-[13px]">{w.when(f, d)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <EnabledSwitch id={f.id} enabled={f.enabled} name={f.name} />
          <Button variant="secondary" onClick={() => setOpen("test")}>
            <FlaskConical aria-hidden /> {t("test.button")}
          </Button>
          <Button variant="secondary" onClick={() => setOpen("edit")}>
            <Pencil aria-hidden /> {t("edit")}
          </Button>
          <Button variant="ghost" onClick={() => setOpen("delete")}>
            <Trash2 aria-hidden /> {t("delete")}
          </Button>
        </div>
      </div>
      <Card className="p-5">
        <h3 className="text-ink mb-3 text-[15px] font-semibold">{t("stepsTitle")}</h3>
        <StepList steps={f.steps} o={d} />
        <p className="text-ink-muted mt-3 text-[12px]">
          {f.stopWhenClosed ? t("stopsWhenClosed") : t("keepsGoing")}
        </p>
      </Card>
      <section className="space-y-3">
        <h3 className="text-ink text-xl font-semibold tracking-tight">{t("history")}</h3>
        {!d.runs.length ? (
          <p className="text-ink-muted text-[14px]">{t("historyEmpty")}</p>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>{t("cols.lead")}</TH>
                <TH>{t("cols.started")}</TH>
                <TH>{t("cols.progress")}</TH>
                <TH>{t("cols.status")}</TH>
                <TH>{t("cols.note")}</TH>
              </TR>
            </THead>
            <TBody>
              {d.runs.map((r) => {
                const skipped = r.log.filter((l) => l.outcome === "skipped");
                return (
                  <TR key={r.id} data-testid="workflow-run">
                    <TD>
                      {r.leadId && r.leadName ? (
                        <Link
                          href={`/leads/${r.leadId}`}
                          className="tap-area text-brand-900 hover:underline"
                        >
                          {r.leadName}
                        </Link>
                      ) : (
                        <span className="text-ink-muted">{t("hiddenLead")}</span>
                      )}
                    </TD>
                    <TD className="whitespace-nowrap">{formatDateTime(r.createdAt)}</TD>
                    <TD className="whitespace-nowrap">
                      {t("progress", {
                        done: Math.min(r.stepIndex, f.steps.length),
                        total: f.steps.length,
                      })}
                    </TD>
                    <TD>
                      <span className="inline-flex flex-wrap gap-1">
                        <RunStatusChip status={r.status} />
                        {r.test ? <StatusChip tone="violet">{t("testChip")}</StatusChip> : null}
                      </span>
                    </TD>
                    <TD className="text-ink-soft text-[13px]">
                      {r.status === "waiting" && r.nextAt
                        ? t("nextAt", { at: formatDateTime(r.nextAt) })
                        : r.stopReason
                          ? t(`stop.${r.stopReason}`)
                          : skipped.length
                            ? skipped.map((s) => t(`skip.${s.reason ?? "other"}`)).join(" · ")
                            : null}
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </section>
      {open === "edit" ? (
        <WorkflowDialog rule={f} o={d} onClose={() => setOpen(null)} />
      ) : open === "test" ? (
        <TestDialog id={f.id} onClose={() => setOpen(null)} />
      ) : open === "delete" ? (
        <Dialog open onOpenChange={(v) => !v && setOpen(null)}>
          <DialogContent title={t("deleteTitle")} description={t("deleteBody")}>
            {error ? <Alert tone="error">{error}</Alert> : null}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setOpen(null)}>
                {t("form.cancel")}
              </Button>
              <Button
                variant="danger"
                disabled={pending}
                onClick={() =>
                  run(
                    () => deleteWorkflowAction({ id: f.id }),
                    () => router.push("/settings/workflows"),
                  )
                }
              >
                <Trash2 aria-hidden /> {t("delete")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

// ---- Test on one lead (M17) ------------------------------------------------------------------------

type TestResult = { status: RunStatus; stopReason: string | null; log: StepOutcome[] };

function TestDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations("workflows");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<{ id: string; title: string; subtitle: string }[]>([]);
  const [lead, setLead] = useState<{ id: string; title: string } | null>(null);
  const [result, setResult] = useState<TestResult | null>(null);
  const [searching, start] = useTransition();
  const { run, pending, error } = useRun();
  const seq = useRef(0);

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) return;
    const n = ++seq.current;
    const timer = setTimeout(() => {
      start(async () => {
        const res = await commandSearch({ q: query });
        if (n === seq.current)
          setResults(res.ok ? res.data.filter((r) => r.type === "lead").slice(0, 6) : []);
      });
    }, 200);
    return () => clearTimeout(timer);
  }, [q]);

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={t("test.title")} description={t("test.body")}>
        <div className="space-y-3">
          {error ? <Alert tone="error">{error}</Alert> : null}
          {result ? (
            <div className="glass-inset space-y-2 rounded-2xl p-3" data-testid="wf-test-result">
              <p className="text-ink flex flex-wrap items-center gap-2 text-[14px] font-semibold">
                {t("test.result")} <RunStatusChip status={result.status} />
              </p>
              {result.stopReason ? (
                <p className="text-ink-soft text-[13px]">
                  {t("test.stopped", { reason: t(`stop.${result.stopReason}`) })}
                </p>
              ) : (
                <p className="text-ink-soft text-[13px]">
                  {t("test.done", { n: result.log.filter((l) => l.outcome === "done").length })}
                </p>
              )}
              <ul className="space-y-1 text-[13px]">
                {result.log.map((l) => (
                  <li key={l.step} className="text-ink">
                    {l.outcome === "done"
                      ? t("test.stepDone", { n: l.step + 1 })
                      : t("test.stepSkipped", {
                          n: l.step + 1,
                          reason: t(`skip.${l.reason ?? "other"}`),
                        })}
                  </li>
                ))}
              </ul>
              <div className="flex justify-end">
                <Button onClick={onClose}>{t("test.close")}</Button>
              </div>
            </div>
          ) : lead ? (
            <div className="space-y-3">
              <div className="glass-inset flex items-center justify-between gap-3 rounded-2xl p-3">
                <span className="min-w-0">
                  <span className="text-ink-muted block text-[12px]">{t("test.pickedLead")}</span>
                  <span className="text-ink text-[14px] font-medium">{lead.title}</span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => setLead(null)}>
                  {t("test.change")}
                </Button>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={onClose}>
                  {t("form.cancel")}
                </Button>
                <Button
                  disabled={pending}
                  onClick={() =>
                    run(async () => {
                      const r = await testWorkflowAction({ id, leadId: lead.id });
                      if (r.ok) setResult(r.data);
                      return r;
                    })
                  }
                >
                  <FlaskConical aria-hidden /> {t("test.run")}
                </Button>
              </div>
            </div>
          ) : (
            <>
              <label className="relative block">
                <span className="sr-only">{t("test.search")}</span>
                <Search
                  className="text-ink-muted pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
                  aria-hidden
                />
                <Input
                  autoFocus
                  value={q}
                  placeholder={t("test.search")}
                  className="pl-9"
                  onChange={(e) => setQ(e.target.value)}
                />
              </label>
              <ul className="space-y-1" aria-busy={searching}>
                {q.trim().length >= 2
                  ? results.map((r) => (
                      <li key={r.id}>
                        <button
                          type="button"
                          onClick={() => setLead({ id: r.id, title: r.title })}
                          className="hover:bg-brand-50 focus-visible:ring-brand-600 flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 text-left text-[14px] focus-visible:ring-2 focus-visible:outline-none"
                        >
                          <span className="text-ink font-medium">{r.title}</span>
                          <span className="text-ink-muted text-[12px]">{r.subtitle}</span>
                        </button>
                      </li>
                    ))
                  : null}
              </ul>
              {q.trim().length >= 2 && !searching && !results.length ? (
                <p className="text-ink-muted text-[13px]">{t("test.noLeads")}</p>
              ) : null}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
