"use client";
import {
  ArrowDown,
  ArrowUp,
  CircleCheck,
  HardHat,
  Megaphone,
  Pencil,
  Plus,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FilePicker } from "@/components/crm/file-picker";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import {
  addPhotoAction,
  completeStageAction,
  deleteStageAction,
  deleteUpdateAction,
  demandSettingsAction,
  moveStageAction,
  removePhotoAction,
  reopenStageAction,
  saveStageAction,
  saveUpdateAction,
} from "@/server/actions/construction";
import type { StageRow, UpdateRow } from "@/server/domain/construction";
import type { ConstructionData } from "@/server/queries/construction";
import { formatDate, formatINR } from "@/lib/format";

const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp";

export type StageState = "done" | "late" | "planned";

export function stageState(
  s: Pick<StageRow, "completedOn" | "plannedOn">,
  today: string,
): StageState {
  if (s.completedOn) return "done";
  return s.plannedOn && s.plannedOn < today ? "late" : "planned";
}

const STATE_TONE: Record<StageState, ChipTone> = {
  done: "emerald",
  late: "rose",
  planned: "sky",
};

export function StageChip({ state }: { state: StageState }) {
  const t = useTranslations("construction.state");
  return <StatusChip tone={STATE_TONE[state]}>{t(state)}</StatusChip>;
}

/** A thin brand progress bar with "4 of 9 stages done". */
export function StageProgress({ done, total }: { done: number; total: number }) {
  const t = useTranslations("construction");
  const pct = total ? Math.round((done * 100) / total) : 0;
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <p className="text-ink-soft text-[13px]">{t("progress", { done, total })}</p>
        <p className="text-kpi text-brand-900 font-semibold tabular-nums">{pct}%</p>
      </div>
      <div
        className="bg-brand-50 h-2 overflow-hidden rounded-full"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={t("progressLabel")}
      >
        <div
          className="bg-brand-600 h-full rounded-full motion-safe:transition-[width] motion-safe:duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

// ---- The project's Construction tab ---------------------------------------------------------------

export function ConstructionBoard({ d, today }: { d: ConstructionData; today: string }) {
  const t = useTranslations("construction");
  const { run, pending, error } = useRun();
  const [stage, setStage] = useState<StageRow | "new" | null>(null);
  const [complete, setComplete] = useState<StageRow | null>(null);
  const [update, setUpdate] = useState<UpdateRow | "new" | null>(null);
  const manage = d.can.manage;
  return (
    <div className="space-y-4" data-testid="construction-board">
      <section className="glass-shine rounded-[var(--radius-card)] p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
            <p className="text-ink-muted mt-0.5 max-w-2xl text-[13px]">{t("subtitle")}</p>
          </div>
          {manage ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => setStage("new")}>
                <Plus aria-hidden /> {t("addStage")}
              </Button>
              <Button size="sm" onClick={() => setUpdate("new")}>
                <Megaphone aria-hidden /> {t("postUpdate")}
              </Button>
            </div>
          ) : null}
        </div>
        <StageProgress done={d.progress.done} total={d.progress.total} />
        <DemandRule d={d} />
      </section>

      <section className="rounded-[var(--radius-card)] border border-white/70 bg-white p-5">
        <h3 className="text-brand-900 mb-3 text-[17px] font-semibold tracking-tight">
          {t("stages")}
        </h3>
        {error ? (
          <Alert tone="error" className="mb-3">
            {error}
          </Alert>
        ) : null}
        {d.stages.length === 0 ? (
          <p className="text-ink-muted glass-inset rounded-xl p-4 text-[14px]">{t("noStages")}</p>
        ) : (
          <ol className="divide-line divide-y" data-testid="stage-list">
            {d.stages.map((s, i) => {
              const st = stageState(s, today);
              return (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3"
                  data-testid="stage-row"
                >
                  <span
                    className={
                      st === "done"
                        ? "flex size-8 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-800"
                        : "bg-brand-50 text-brand-800 flex size-8 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold tabular-nums"
                    }
                    aria-hidden
                  >
                    {st === "done" ? <CircleCheck className="size-4" /> : i + 1}
                  </span>
                  <div className="min-w-40 flex-1">
                    <p className="text-ink text-[15px] font-medium">
                      {s.name}
                      {s.towerName ? (
                        <span className="text-ink-muted ml-1.5 text-[12px] font-normal">
                          · {s.towerName}
                        </span>
                      ) : null}
                    </p>
                    <p className="text-ink-muted text-[12px]">
                      {s.completedOn
                        ? t("doneOn", { date: formatDate(s.completedOn) })
                        : s.plannedOn
                          ? t("plannedOn", { date: formatDate(s.plannedOn) })
                          : t("noDate")}
                      {s.linked
                        ? ` · ${t(s.completedOn ? "linkedDone" : "linkedWaiting", {
                            n: s.linked,
                            amount: formatINR(s.linkedPaise),
                          })}`
                        : ""}
                    </p>
                  </div>
                  <StageChip state={st} />
                  {manage ? (
                    <span className="flex flex-wrap items-center gap-1">
                      {s.completedOn ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={pending}
                          onClick={() => {
                            if (window.confirm(t("reopenConfirm")))
                              run(() => reopenStageAction({ stageId: s.id }));
                          }}
                        >
                          <Undo2 aria-hidden /> {t("reopen")}
                        </Button>
                      ) : (
                        <Button variant="outline" size="sm" onClick={() => setComplete(s)}>
                          <CircleCheck aria-hidden /> {t("markDone")}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`${t("moveUp")} ${s.name}`}
                        disabled={pending || i === 0}
                        onClick={() =>
                          run(() => moveStageAction({ stageId: s.id, direction: "up" }))
                        }
                      >
                        <ArrowUp aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`${t("moveDown")} ${s.name}`}
                        disabled={pending || i === d.stages.length - 1}
                        onClick={() =>
                          run(() => moveStageAction({ stageId: s.id, direction: "down" }))
                        }
                      >
                        <ArrowDown aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`${t("editStage")} ${s.name}`}
                        onClick={() => setStage(s)}
                      >
                        <Pencil aria-hidden />
                      </Button>
                      {!s.completedOn && !s.linked ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`${t("deleteStage")} ${s.name}`}
                          disabled={pending}
                          onClick={() => {
                            if (window.confirm(t("deleteStageConfirm")))
                              run(() => deleteStageAction({ stageId: s.id }));
                          }}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      ) : null}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section className="space-y-3">
        <h3 className="text-brand-900 text-[17px] font-semibold tracking-tight">{t("updates")}</h3>
        {d.updates.length === 0 ? (
          <p className="text-ink-muted glass-inset rounded-xl p-4 text-[14px]">{t("noUpdates")}</p>
        ) : (
          <ul className="grid gap-3 lg:grid-cols-2" data-testid="update-list">
            {d.updates.map((u) => (
              <UpdateCard
                key={u.id}
                u={u}
                manage={manage}
                storage={d.storage}
                onEdit={() => setUpdate(u)}
              />
            ))}
          </ul>
        )}
      </section>

      {stage ? (
        <StageDialog
          d={d}
          stage={stage === "new" ? null : stage}
          onOpenChange={(o) => !o && setStage(null)}
        />
      ) : null}
      {complete ? (
        <CompleteDialog
          s={complete}
          today={today}
          days={d.demandDays}
          onOpenChange={(o) => !o && setComplete(null)}
        />
      ) : null}
      {update ? (
        <UpdateDialog
          d={d}
          today={today}
          update={update === "new" ? null : update}
          onOpenChange={(o) => !o && setUpdate(null)}
        />
      ) : null}
    </div>
  );
}

/** One site update: date, title, note, photos, and whether buyers see it. */
export function UpdateCard({
  u,
  manage,
  onEdit,
  storage = true,
  photoUrl = (id) => `/api/construction-photos/${id}`,
}: {
  /** Files can be stored and shown (off in some local setups). */
  storage?: boolean;
  u: Pick<
    UpdateRow,
    "id" | "title" | "body" | "postedOn" | "towerName" | "stageName" | "photos"
  > & {
    sharedWithBuyers?: boolean;
  };
  manage?: boolean;
  onEdit?: () => void;
  photoUrl?: (id: string) => string;
}) {
  const t = useTranslations("construction");
  const { run, pending, error, fieldErr } = useRun();
  return (
    <li
      className="glass-shine rounded-[var(--radius-card)] p-4 motion-safe:transition-transform motion-safe:duration-200 motion-safe:hover:-translate-y-1.5"
      data-testid="update-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-ink-muted text-[12px]">
            {formatDate(u.postedOn)}
            {u.towerName ? ` · ${u.towerName}` : ""}
          </p>
          <p className="text-brand-900 text-[15px] font-semibold">{u.title}</p>
        </div>
        <span className="flex flex-wrap items-center gap-1.5">
          {u.stageName ? (
            <StatusChip tone="violet">
              <HardHat className="size-3" aria-hidden /> {u.stageName}
            </StatusChip>
          ) : null}
          {u.sharedWithBuyers !== undefined ? (
            <StatusChip tone={u.sharedWithBuyers ? "emerald" : "neutral"}>
              {u.sharedWithBuyers ? t("buyersSee") : t("staffOnly")}
            </StatusChip>
          ) : null}
        </span>
      </div>
      {u.body ? (
        <p className="text-ink-soft mt-1.5 text-[14px] whitespace-pre-line">{u.body}</p>
      ) : null}
      {error || fieldErr("file") ? (
        <Alert tone="error" className="mt-2">
          {fieldErr("file") ?? error}
        </Alert>
      ) : null}
      {storage && u.photos.length ? (
        <div className="mt-3 grid grid-cols-3 gap-2">
          {u.photos.map((p, i) => (
            <div key={p.id} className="group relative">
              <a
                href={photoUrl(p.id)}
                target="_blank"
                rel="noopener"
                className="focus-visible:ring-brand-600 block overflow-hidden rounded-2xl focus-visible:ring-2 focus-visible:outline-none"
                aria-label={t("photoOf", { title: u.title, n: i + 1 })}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- private, presigned, short-lived */}
                <img
                  src={photoUrl(p.id)}
                  alt={t("photoOf", { title: u.title, n: i + 1 })}
                  loading="lazy"
                  className="aspect-[4/3] w-full object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-[1.04]"
                />
              </a>
              {manage ? (
                <button
                  type="button"
                  aria-label={t("removePhoto")}
                  disabled={pending}
                  onClick={() => {
                    if (window.confirm(t("removePhotoConfirm")))
                      run(() => removePhotoAction({ attachmentId: p.id }));
                  }}
                  className="focus-visible:ring-brand-600 absolute top-1.5 right-1.5 inline-flex size-8 items-center justify-center rounded-full bg-white/90 text-rose-700 shadow focus-visible:ring-2 focus-visible:outline-none"
                >
                  <X className="size-4" aria-hidden />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {manage ? (
        <div className="mt-3 flex flex-wrap items-center gap-1">
          {storage && u.photos.length < 6 ? (
            <FilePicker
              label={t("addPhoto")}
              variant="ghost"
              accept={PHOTO_ACCEPT}
              pending={pending}
              testId={`photo-input-${u.id}`}
              onFile={(file) => run(() => addPhotoAction({ updateId: u.id, file }))}
            />
          ) : null}
          <Button variant="ghost" size="sm" onClick={onEdit}>
            <Pencil aria-hidden /> {t("edit")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => {
              if (window.confirm(t("deleteUpdateConfirm")))
                run(() => deleteUpdateAction({ updateId: u.id }));
            }}
          >
            <Trash2 aria-hidden /> {t("delete")}
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function DemandRule({ d }: { d: ConstructionData }) {
  const t = useTranslations("construction.rule");
  const { run, pending, error, fieldErr } = useRun();
  const [days, setDays] = useState(String(d.demandDays));
  const [saved, setSaved] = useState(false);
  if (!d.can.settings)
    return (
      <p className="text-ink-muted mt-3 text-[13px]">{t("summary", { days: d.demandDays })}</p>
    );
  return (
    <form
      className="mt-4 flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        setSaved(false);
        run(
          () => demandSettingsAction({ days: Number(days) }),
          () => setSaved(true),
        );
      }}
    >
      <Field label={t("days")} htmlFor="demand-days" hint={t("hint")} error={fieldErr("days")}>
        <Input
          id="demand-days"
          type="number"
          min={0}
          max={90}
          className="w-28"
          value={days}
          onChange={(e) => setDays(e.target.value)}
        />
      </Field>
      <Button type="submit" variant="secondary" size="sm" loading={pending} className="mb-[22px]">
        {t("save")}
      </Button>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {saved ? <Alert tone="success">{t("saved")}</Alert> : null}
    </form>
  );
}

function StageDialog({
  d,
  stage,
  onOpenChange,
}: {
  d: ConstructionData;
  stage: StageRow | null;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("construction");
  const { run, pending, error, fieldErr } = useRun();
  const [f, setF] = useState({
    name: stage?.name ?? "",
    towerId: stage?.towerId ?? "",
    plannedOn: stage?.plannedOn ?? "",
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={stage ? t("editStage") : t("addStage")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                saveStageAction({
                  ...(stage ? { id: stage.id } : {}),
                  projectId: d.project.id,
                  name: f.name,
                  towerId: f.towerId || null,
                  plannedOn: f.plannedOn,
                }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field
            label={t("stageName")}
            htmlFor="st-name"
            hint={t("stageNameHint")}
            error={fieldErr("name")}
          >
            <Input
              id="st-name"
              required
              maxLength={80}
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            {d.towers.length ? (
              <Field label={t("tower")} htmlFor="st-tower" error={fieldErr("towerId")}>
                <Select
                  id="st-tower"
                  value={f.towerId}
                  onChange={(e) => setF({ ...f, towerId: e.target.value })}
                >
                  <option value="">{t("wholeProject")}</option>
                  {d.towers.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <Field label={t("planned")} htmlFor="st-planned" error={fieldErr("plannedOn")}>
              <Input
                id="st-planned"
                type="date"
                value={f.plannedOn}
                onChange={(e) => setF({ ...f, plannedOn: e.target.value })}
              />
            </Field>
          </div>
          <Button type="submit" className="w-full" loading={pending}>
            {t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CompleteDialog({
  s,
  today,
  days,
  onOpenChange,
}: {
  s: StageRow;
  today: string;
  days: number;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("construction");
  const { run, pending, error, fieldErr } = useRun();
  const [on, setOn] = useState(today);
  const [result, setResult] = useState<{ demanded: number; dueOn: string } | null>(null);
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("completeTitle", { stage: s.name })}>
        {result ? (
          <div className="space-y-4" data-testid="complete-result">
            <Alert tone="success">
              {result.demanded
                ? t("demandedResult", { n: result.demanded, date: formatDate(result.dueOn) })
                : t("noneDemanded")}
            </Alert>
            <p className="text-ink-muted text-[13px]">{t("demandedNext")}</p>
            <Button className="w-full" onClick={() => onOpenChange(false)}>
              {t("close")}
            </Button>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              let r: { demanded: number; dueOn: string } | null = null;
              run(
                async () => {
                  const res = await completeStageAction({ stageId: s.id, completedOn: on });
                  if (res.ok) r = res.data;
                  return res;
                },
                () => setResult(r),
              );
            }}
          >
            {error ? <Alert tone="error">{error}</Alert> : null}
            <Field label={t("doneDay")} htmlFor="st-done" error={fieldErr("completedOn")}>
              <Input
                id="st-done"
                type="date"
                required
                max={today}
                value={on}
                onChange={(e) => setOn(e.target.value)}
              />
            </Field>
            <p className="glass-inset text-ink-soft rounded-xl p-3 text-[13px]">
              {s.linked
                ? t("completeHint", { n: s.linked, amount: formatINR(s.linkedPaise), days })
                : t("completeHintNone")}
            </p>
            <Button type="submit" className="w-full" loading={pending}>
              <CircleCheck aria-hidden /> {t("markDone")}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function UpdateDialog({
  d,
  today,
  update,
  onOpenChange,
}: {
  d: ConstructionData;
  today: string;
  update: UpdateRow | null;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("construction");
  const { run, pending, error, fieldErr } = useRun();
  const [f, setF] = useState({
    title: update?.title ?? "",
    body: update?.body ?? "",
    postedOn: update?.postedOn ?? today,
    towerId: update?.towerId ?? "",
    stageId: update?.stageId ?? "",
    sharedWithBuyers: update?.sharedWithBuyers ?? true,
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        title={update ? t("editUpdate") : t("postUpdate")}
        description={t("photosAfter")}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                saveUpdateAction({
                  ...(update ? { id: update.id } : {}),
                  projectId: d.project.id,
                  title: f.title,
                  body: f.body,
                  postedOn: f.postedOn,
                  towerId: f.towerId || null,
                  stageId: f.stageId || null,
                  sharedWithBuyers: f.sharedWithBuyers,
                }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field
            label={t("updateTitle")}
            htmlFor="up-title"
            hint={t("updateTitleHint")}
            error={fieldErr("title")}
          >
            <Input
              id="up-title"
              required
              maxLength={120}
              value={f.title}
              onChange={(e) => setF({ ...f, title: e.target.value })}
            />
          </Field>
          <Field label={t("note")} htmlFor="up-body" error={fieldErr("body")}>
            <Textarea
              id="up-body"
              rows={3}
              maxLength={2000}
              value={f.body}
              onChange={(e) => setF({ ...f, body: e.target.value })}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("date")} htmlFor="up-date" error={fieldErr("postedOn")}>
              <Input
                id="up-date"
                type="date"
                required
                max={today}
                value={f.postedOn}
                onChange={(e) => setF({ ...f, postedOn: e.target.value })}
              />
            </Field>
            {d.towers.length ? (
              <Field label={t("tower")} htmlFor="up-tower" error={fieldErr("towerId")}>
                <Select
                  id="up-tower"
                  value={f.towerId}
                  onChange={(e) => setF({ ...f, towerId: e.target.value })}
                >
                  <option value="">{t("wholeProject")}</option>
                  {d.towers.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {d.stages.length ? (
              <Field label={t("aboutStage")} htmlFor="up-stage" error={fieldErr("stageId")}>
                <Select
                  id="up-stage"
                  value={f.stageId}
                  onChange={(e) => setF({ ...f, stageId: e.target.value })}
                >
                  <option value="">{t("noStage")}</option>
                  {d.stages.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.towerName ? `${x.name} · ${x.towerName}` : x.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
          </div>
          <label className="flex min-h-10 items-center gap-3 text-[14px]">
            <Switch
              checked={f.sharedWithBuyers}
              onCheckedChange={(v) => setF({ ...f, sharedWithBuyers: v })}
              aria-label={t("shareLabel")}
            />
            <span className="text-ink">{t("shareLabel")}</span>
          </label>
          <Button type="submit" className="w-full" loading={pending}>
            {t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
