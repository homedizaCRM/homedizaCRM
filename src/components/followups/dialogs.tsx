"use client";
import type { ActionResult } from "@/server/ops/errors";
import {
  VISIT_CONCERNS,
  VISIT_LIKES,
  VISIT_NEXT_STEPS,
  type VisitConcern,
  type VisitLike,
  type VisitNextStep,
} from "@/lib/visit-day";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import {
  createTaskAction,
  logCallAction,
  rescheduleVisitAction,
  scheduleVisitAction,
  sendMessageAction,
  setVisitStatusAction,
  updateTaskAction,
} from "@/server/actions/followups";
import {
  CALL_OUTCOMES,
  TASK_KINDS,
  TASK_PRIORITIES,
  UNREACHED_OUTCOMES,
  VISIT_INTEREST,
  type CallOutcome,
  type TaskKind,
  type TaskPriority,
  type TemplateVariable,
  type VisitInterest,
} from "@/lib/followup-options";
import { istDayStart, toIstLocal } from "@/lib/ist";

export type Option = { id: string; name: string };
export type Person = { userId: string; name: string };
export type TemplateOption = {
  id: string;
  label: string;
  body: string;
  variables: TemplateVariable[];
};

const inMinutes = (m: number) => toIstLocal(new Date(Date.now() + m * 60_000));
/** 10:00 IST on the day `days` from today. */
const atTen = (days: number) =>
  toIstLocal(new Date(istDayStart(new Date(), days).getTime() + 600 * 60_000));

// ---- Task -------------------------------------------------------------------------------------------

export type TaskDraft = {
  id?: string;
  title: string;
  kind: TaskKind;
  priority: TaskPriority;
  dueAt: string;
  assigneeId: string;
};

export function TaskDialog({
  open,
  onOpenChange,
  leadId,
  assignees,
  initial,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  leadId: string;
  assignees: Person[];
  initial?: TaskDraft;
}) {
  const t = useTranslations("followups.tasks");
  const { run, pending, error, fieldErr } = useRun();
  const [d, setD] = useState<TaskDraft>(
    initial ?? {
      title: "",
      kind: "call",
      priority: "normal",
      dueAt: inMinutes(60),
      assigneeId: "",
    },
  );
  const save = () =>
    run(
      () =>
        d.id
          ? updateTaskAction({
              taskId: d.id,
              title: d.title,
              kind: d.kind,
              priority: d.priority,
              dueAt: d.dueAt,
              ...(d.assigneeId ? { assigneeId: d.assigneeId } : {}),
            })
          : createTaskAction({
              leadId,
              title: d.title,
              kind: d.kind,
              priority: d.priority,
              dueAt: d.dueAt,
              ...(d.assigneeId ? { assigneeId: d.assigneeId } : {}),
            }),
      () => onOpenChange(false),
    );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={d.id ? t("edit") : t("add")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("title")} htmlFor="task-title" error={fieldErr("title")}>
            <Input
              id="task-title"
              value={d.title}
              placeholder={t("titlePlaceholder")}
              maxLength={200}
              required
              onChange={(e) => setD({ ...d, title: e.target.value })}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("kind")} htmlFor="task-kind">
              <Select
                id="task-kind"
                value={d.kind}
                onChange={(e) => setD({ ...d, kind: e.target.value as TaskKind })}
              >
                {TASK_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`kinds.${k}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("priority")} htmlFor="task-priority">
              <Select
                id="task-priority"
                value={d.priority}
                onChange={(e) => setD({ ...d, priority: e.target.value as TaskPriority })}
              >
                {TASK_PRIORITIES.map((k) => (
                  <option key={k} value={k}>
                    {t(`priorities.${k}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label={t("due")} htmlFor="task-due" error={fieldErr("dueAt")}>
            <Input
              id="task-due"
              type="datetime-local"
              value={d.dueAt}
              required
              onChange={(e) => setD({ ...d, dueAt: e.target.value })}
            />
            <div className="mt-2 flex flex-wrap gap-2">
              {(
                [
                  ["in1h", inMinutes(60)],
                  ["tomorrow", atTen(1)],
                  ["in3d", atTen(3)],
                ] as const
              ).map(([k, v]) => (
                <button
                  key={k}
                  type="button"
                  className="glass-inset text-brand-900 hover:bg-brand-50 focus-visible:ring-brand-600 rounded-full px-3 py-1 text-[12px] focus-visible:ring-2 focus-visible:outline-none"
                  onClick={() => setD({ ...d, dueAt: v })}
                >
                  {t(`quick.${k}`)}
                </button>
              ))}
            </div>
          </Field>
          {assignees.length > 1 ? (
            <Field label={t("assignee")} htmlFor="task-assignee" error={fieldErr("assigneeId")}>
              <Select
                id="task-assignee"
                value={d.assigneeId}
                onChange={(e) => setD({ ...d, assigneeId: e.target.value })}
              >
                <option value="">—</option>
                {assignees.map((a) => (
                  <option key={a.userId} value={a.userId}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <Button type="submit" className="w-full" disabled={pending || !d.title.trim()}>
            {t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Visit ------------------------------------------------------------------------------------------

export type VisitDraft = {
  id?: string;
  scheduledAt: string;
  durationMinutes: number;
  projectId: string;
  agentId: string;
  pickup: boolean;
  pickupAddress: string;
  pickupAt: string;
  pickupNote: string;
  hasSavedAddress?: boolean;
};

export function VisitDialog({
  open,
  onOpenChange,
  leadId,
  projects,
  agents,
  templates,
  canConfirm,
  initial,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  leadId: string;
  projects: Option[];
  agents: Person[];
  templates: TemplateOption[];
  canConfirm: boolean;
  initial?: VisitDraft;
}) {
  const t = useTranslations("followups.visits");
  const { run, pending, error, fieldErr } = useRun();
  const [d, setD] = useState<VisitDraft>(
    initial ?? {
      scheduledAt: atTen(1).replace("T10:00", "T11:00"),
      durationMinutes: 60,
      projectId: projects[0]?.id ?? "",
      agentId: "",
      pickup: false,
      pickupAddress: "",
      pickupAt: "",
      pickupNote: "",
    },
  );
  const [confirmId, setConfirmId] = useState("");
  const body = {
    scheduledAt: d.scheduledAt,
    durationMinutes: d.durationMinutes,
    projectId: d.projectId || null,
    ...(d.agentId ? { agentId: d.agentId } : {}),
    pickup: d.pickup,
    pickupAddress: d.pickup && d.pickupAddress.trim() ? d.pickupAddress : null,
    pickupAt: d.pickup && d.pickupAt ? d.pickupAt : null,
    pickupNote: d.pickup && d.pickupNote.trim() ? d.pickupNote : null,
  };
  const save = () =>
    run(
      () =>
        d.id
          ? rescheduleVisitAction({ visitId: d.id, ...body })
          : scheduleVisitAction({ leadId, ...body, confirmTemplateId: confirmId || null }),
      () => onOpenChange(false),
    );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={d.id ? t("edit") : t("book")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="grid grid-cols-[1fr_auto] gap-3">
            <Field label={t("when")} htmlFor="visit-when" error={fieldErr("scheduledAt")}>
              <Input
                id="visit-when"
                type="datetime-local"
                value={d.scheduledAt}
                required
                onChange={(e) => setD({ ...d, scheduledAt: e.target.value })}
              />
            </Field>
            <Field label={t("duration")} htmlFor="visit-duration">
              <Select
                id="visit-duration"
                value={d.durationMinutes}
                onChange={(e) => setD({ ...d, durationMinutes: Number(e.target.value) })}
              >
                {[30, 45, 60, 90, 120].map((m) => (
                  <option key={m} value={m}>
                    {m} min
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label={t("project")} htmlFor="visit-project" error={fieldErr("projectId")}>
            <Select
              id="visit-project"
              value={d.projectId}
              onChange={(e) => setD({ ...d, projectId: e.target.value })}
            >
              <option value="">{t("noProject")}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          {agents.length > 1 ? (
            <Field label={t("agent")} htmlFor="visit-agent" error={fieldErr("agentId")}>
              <Select
                id="visit-agent"
                value={d.agentId}
                onChange={(e) => setD({ ...d, agentId: e.target.value })}
              >
                <option value="">—</option>
                {agents.map((a) => (
                  <option key={a.userId} value={a.userId}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <label className="flex min-h-10 items-center justify-between gap-3 text-[14px]">
            <span className="text-ink">{t("pickup")}</span>
            <Switch
              checked={d.pickup}
              onCheckedChange={(v) => setD({ ...d, pickup: v })}
              aria-label={t("pickup")}
            />
          </label>
          {d.pickup ? (
            <div className="glass-inset space-y-3 rounded-[var(--radius-media)] p-3">
              <Field
                label={t("pickupAddress")}
                htmlFor="visit-address"
                error={fieldErr("pickupAddress")}
                {...(d.hasSavedAddress ? { hint: t("pickupAddressKeep") } : {})}
              >
                <Textarea
                  id="visit-address"
                  rows={2}
                  maxLength={300}
                  value={d.pickupAddress}
                  onChange={(e) => setD({ ...d, pickupAddress: e.target.value })}
                />
              </Field>
              <Field label={t("pickupAt")} htmlFor="visit-pickup-at" error={fieldErr("pickupAt")}>
                <Input
                  id="visit-pickup-at"
                  type="datetime-local"
                  value={d.pickupAt}
                  onChange={(e) => setD({ ...d, pickupAt: e.target.value })}
                />
              </Field>
              <Field label={t("pickupNote")} htmlFor="visit-pickup-note">
                <Input
                  id="visit-pickup-note"
                  maxLength={200}
                  placeholder={t("pickupNotePlaceholder")}
                  value={d.pickupNote}
                  onChange={(e) => setD({ ...d, pickupNote: e.target.value })}
                />
              </Field>
            </div>
          ) : null}
          {!d.id && templates.length ? (
            canConfirm ? (
              <Field label={t("confirmOnWhatsapp")} htmlFor="visit-confirm">
                <Select
                  id="visit-confirm"
                  value={confirmId}
                  onChange={(e) => setConfirmId(e.target.value)}
                >
                  <option value="">—</option>
                  {templates.map((tp) => (
                    <option key={tp.id} value={tp.id}>
                      {tp.label}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : (
              <p className="text-ink-muted text-[12px]">{t("confirmNeedsConsent")}</p>
            )
          ) : null}
          <Button type="submit" className="w-full" disabled={pending}>
            {d.id ? t("saveChanges") : t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function VisitOutcomeDialog({
  open,
  onOpenChange,
  visitId,
  mode,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  visitId: string;
  mode: "done" | "no_show" | "cancelled";
}) {
  const t = useTranslations("followups.visits");
  const tv = useTranslations("visits");
  const { run, pending, error } = useRun();
  const [interest, setInterest] = useState<VisitInterest>("warm");
  const [rating, setRating] = useState("");
  const [text, setText] = useState("");
  const [liked, setLiked] = useState<VisitLike[]>([]);
  const [concerns, setConcerns] = useState<VisitConcern[]>([]);
  const [nextStep, setNextStep] = useState<VisitNextStep | null>(null);
  const save = () =>
    run(
      () =>
        setVisitStatusAction({
          visitId,
          outcome:
            mode === "done"
              ? {
                  status: "done",
                  interest,
                  rating: rating ? Number(rating) : null,
                  feedback: text.trim() || null,
                  liked,
                  concerns,
                  nextStep,
                }
              : mode === "no_show"
                ? { status: "no_show", feedback: text.trim() || null }
                : { status: "cancelled", reason: text.trim() || null },
        }),
      () => onOpenChange(false),
    );
  const title =
    mode === "done" ? t("outcomeTitle") : mode === "no_show" ? tv("noShow") : tv("cancel");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          {mode === "done" ? (
            <>
              <fieldset>
                <legend className="text-ink-soft mb-1.5 text-[13px] font-medium">
                  {t("interest")}
                </legend>
                <div className="flex flex-wrap gap-2">
                  {VISIT_INTEREST.map((i) => (
                    <label
                      key={i}
                      className={`focus-within:ring-brand-600 cursor-pointer rounded-full px-3.5 py-2 text-[13px] focus-within:ring-2 ${interest === i ? "bg-brand-900 text-white" : "glass-inset text-brand-900"}`}
                    >
                      <input
                        type="radio"
                        name="interest"
                        value={i}
                        checked={interest === i}
                        onChange={() => setInterest(i)}
                        className="sr-only"
                      />
                      {tv(`interest.${i}`)}
                    </label>
                  ))}
                </div>
              </fieldset>
              <ChipPicker
                legend={t("liked")}
                name="liked"
                options={VISIT_LIKES}
                label={(k) => tv(`liked.${k}`)}
                value={liked}
                onChange={setLiked}
              />
              <ChipPicker
                legend={t("concerns")}
                name="concerns"
                options={VISIT_CONCERNS}
                label={(k) => tv(`concern.${k}`)}
                value={concerns}
                onChange={setConcerns}
              />
              <fieldset>
                <legend className="text-ink-soft mb-1.5 text-[13px] font-medium">
                  {t("nextStep")}
                </legend>
                <div className="flex flex-wrap gap-2">
                  {VISIT_NEXT_STEPS.map((k) => (
                    <label
                      key={k}
                      className={`focus-within:ring-brand-600 inline-flex min-h-10 cursor-pointer items-center rounded-full px-3.5 text-[13px] focus-within:ring-2 ${nextStep === k ? "bg-brand-900 text-white" : "glass-inset text-brand-900"}`}
                    >
                      <input
                        type="radio"
                        name="nextStep"
                        value={k}
                        checked={nextStep === k}
                        onChange={() => setNextStep(k)}
                        className="sr-only"
                      />
                      {tv(`nextStep.${k}`)}
                    </label>
                  ))}
                </div>
                <p className="text-ink-muted mt-1 text-[12px]">{t("nextHint")}</p>
              </fieldset>
              <Field label={t("yourRating")} htmlFor="visit-rating">
                <Select
                  id="visit-rating"
                  value={rating}
                  onChange={(e) => setRating(e.target.value)}
                >
                  <option value="">—</option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          ) : null}
          <Field
            label={
              mode === "done"
                ? t("feedback")
                : mode === "no_show"
                  ? t("noShowNote")
                  : tv("cancelReason")
            }
            htmlFor="visit-text"
          >
            <Textarea
              id="visit-text"
              rows={3}
              maxLength={1000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </Field>
          <Button
            type="submit"
            className="w-full"
            variant={mode === "cancelled" ? "danger" : "primary"}
            disabled={pending}
          >
            {mode === "done" ? t("save_outcome") : title}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Call outcome -----------------------------------------------------------------------------------

export function CallOutcomeDialog({
  open,
  onOpenChange,
  leadId,
  callId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  leadId: string;
  callId: string | null;
}) {
  const t = useTranslations("followups.call");
  const { run, pending, error } = useRun();
  const [outcome, setOutcome] = useState<CallOutcome>("interested");
  const [note, setNote] = useState("");
  const [minutes, setMinutes] = useState("");
  const [plan, setPlan] = useState(true);
  const [when, setWhen] = useState(atTen(1));
  const [next, setNext] = useState(t("followUpTitleDefault"));
  const reached = !UNREACHED_OUTCOMES.includes(outcome);
  const save = () =>
    run(
      () =>
        logCallAction({
          leadId,
          callId,
          outcome,
          note: note.trim() || null,
          durationMinutes: minutes ? Number(minutes) : null,
          followUp:
            plan && outcome !== "not_interested" && outcome !== "wrong_number"
              ? { dueAt: when, title: next }
              : null,
        }),
      () => onOpenChange(false),
    );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t("logTitle")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <fieldset>
            <legend className="text-ink-soft mb-1.5 text-[13px] font-medium">{t("outcome")}</legend>
            <div className="flex flex-wrap gap-2">
              {CALL_OUTCOMES.map((o) => (
                <label
                  key={o}
                  className={`focus-within:ring-brand-600 cursor-pointer rounded-full px-3.5 py-2 text-[13px] focus-within:ring-2 ${outcome === o ? "bg-brand-900 text-white" : "glass-inset text-brand-900"}`}
                >
                  <input
                    type="radio"
                    name="call-outcome"
                    value={o}
                    checked={outcome === o}
                    onChange={() => setOutcome(o)}
                    className="sr-only"
                  />
                  {t(`outcomes.${o}`)}
                </label>
              ))}
            </div>
          </fieldset>
          {reached ? (
            <div className="grid grid-cols-[1fr_7rem] gap-3">
              <Field label={t("note")} htmlFor="call-note">
                <Textarea
                  id="call-note"
                  rows={2}
                  maxLength={1000}
                  placeholder={t("notePlaceholder")}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </Field>
              <Field label={t("minutes")} htmlFor="call-minutes">
                <Input
                  id="call-minutes"
                  inputMode="numeric"
                  value={minutes}
                  onChange={(e) => setMinutes(e.target.value.replace(/\D/g, "").slice(0, 3))}
                />
              </Field>
            </div>
          ) : null}
          {outcome !== "not_interested" && outcome !== "wrong_number" ? (
            <div className="glass-inset space-y-3 rounded-[var(--radius-media)] p-3">
              <label className="flex min-h-10 items-center justify-between gap-3 text-[14px]">
                <span className="text-ink">{t("followUp")}</span>
                <Switch checked={plan} onCheckedChange={setPlan} aria-label={t("followUp")} />
              </label>
              {plan ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t("followUpTitle")} htmlFor="call-next">
                    <Input
                      id="call-next"
                      maxLength={200}
                      value={next}
                      onChange={(e) => setNext(e.target.value)}
                    />
                  </Field>
                  <Field label={t("when")} htmlFor="call-when">
                    <Input
                      id="call-when"
                      type="datetime-local"
                      value={when}
                      onChange={(e) => setWhen(e.target.value)}
                    />
                  </Field>
                </div>
              ) : null}
            </div>
          ) : null}
          <Button type="submit" className="w-full" disabled={pending}>
            {t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- WhatsApp template -------------------------------------------------------------------------------

export function WhatsappDialog({
  open,
  onOpenChange,
  leadId,
  templates,
  testMode,
  preview,
  send,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  leadId: string;
  templates: TemplateOption[];
  testMode: boolean;
  /** M36: send through another action (a win-back check-in) instead of a plain message. */
  send?: (templateId: string, custom: string[]) => Promise<ActionResult<unknown>>;
  /** Known values for the preview (first name, agent, firm). The server fills the real message. */
  preview: Partial<Record<TemplateVariable["field"], string>>;
}) {
  const t = useTranslations("followups.whatsapp");
  const { run, pending, error } = useRun();
  const [id, setId] = useState(templates[0]?.id ?? "");
  const [custom, setCustom] = useState<string[]>([]);
  const tpl = templates.find((x) => x.id === id);
  const customSlots = useMemo(
    () =>
      (tpl?.variables ?? []).map((v, i) => ({ v, n: i + 1 })).filter((x) => x.v.field === "custom"),
    [tpl],
  );
  const text = useMemo(() => {
    if (!tpl) return "";
    let k = 0;
    const vals = tpl.variables.map((v) =>
      v.field === "custom"
        ? custom[k++] || `[${v.fallback ?? "…"}]`
        : (preview[v.field] ?? `[${v.fallback ?? "…"}]`),
    );
    return tpl.body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => vals[Number(n) - 1] ?? "");
  }, [tpl, custom, preview]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t("title")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                send ? send(id, custom) : sendMessageAction({ leadId, templateId: id, custom }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          {testMode ? <Alert tone="info">{t("testMode")}</Alert> : null}
          <Field label={t("template")} htmlFor="wa-template">
            <Select
              id="wa-template"
              value={id}
              onChange={(e) => {
                setId(e.target.value);
                setCustom([]);
              }}
            >
              {templates.map((tp) => (
                <option key={tp.id} value={tp.id}>
                  {tp.label}
                </option>
              ))}
            </Select>
          </Field>
          {customSlots.map((s, i) => (
            <Field key={s.n} label={t("custom", { n: s.n })} htmlFor={`wa-custom-${s.n}`}>
              <Input
                id={`wa-custom-${s.n}`}
                maxLength={200}
                value={custom[i] ?? ""}
                onChange={(e) => {
                  const next = [...custom];
                  next[i] = e.target.value;
                  setCustom(next);
                }}
              />
            </Field>
          ))}
          <div>
            <p className="text-ink-soft mb-1.5 text-[13px] font-medium">{t("preview")}</p>
            <div className="bg-brand-50 border-brand-100 text-ink rounded-[var(--radius-media)] border px-4 py-3 text-[14px] whitespace-pre-wrap">
              {text}
            </div>
          </div>
          <Button type="submit" variant="whatsapp" className="w-full" disabled={pending || !id}>
            {t("sendNow")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Toggle chips for a short fixed list (what the buyer liked, what held them back). */
function ChipPicker<K extends string>({
  legend,
  name,
  options,
  label,
  value,
  onChange,
}: {
  legend: string;
  name: string;
  options: readonly K[];
  label: (k: K) => string;
  value: K[];
  onChange: (v: K[]) => void;
}) {
  return (
    <fieldset>
      <legend className="text-ink-soft mb-1.5 text-[13px] font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((k) => {
          const on = value.includes(k);
          return (
            <label
              key={k}
              className={`focus-within:ring-brand-600 inline-flex min-h-10 cursor-pointer items-center rounded-full px-3.5 text-[13px] focus-within:ring-2 ${on ? "bg-brand-900 text-white" : "glass-inset text-brand-900"}`}
            >
              <input
                type="checkbox"
                name={name}
                value={k}
                checked={on}
                onChange={() => onChange(on ? value.filter((x) => x !== k) : [...value, k])}
                className="sr-only"
              />
              {label(k)}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
