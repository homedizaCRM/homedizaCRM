"use client";
import {
  Check,
  CircleCheck,
  KeyRound,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Wrench,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/crm/use-run";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import {
  possessionChecklistAction,
  possessionHandOverAction,
  possessionSaveAction,
  possessionUndoAction,
  snagAddAction,
  snagDeleteAction,
  snagStatusAction,
} from "@/server/actions/possession";
import type { PossessionData } from "@/server/queries/possession";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import {
  CHECKLIST_ITEMS,
  SNAG_ROOMS,
  type PossessionStatus,
  type SnagRoom,
  type SnagStatus,
} from "@/lib/possession-options";

export const POSSESSION_TONE: Record<PossessionStatus, ChipTone> = {
  not_set: "neutral",
  upcoming: "sky",
  snagging: "amber",
  ready: "emerald",
  handed_over: "emerald",
};
export const SNAG_TONE: Record<SnagStatus, ChipTone> = {
  open: "amber",
  fixed: "sky",
  accepted: "emerald",
};

export function PossessionStatusChip({ status }: { status: PossessionStatus }) {
  const t = useTranslations("possession.status");
  return <StatusChip tone={POSSESSION_TONE[status]}>{t(status)}</StatusChip>;
}

/** "In 20 days", "Today" or "5 days late", from the server's day count. */
export function DaysLeft({ days, className }: { days: number | null; className?: string }) {
  const t = useTranslations("possession");
  if (days === null) return null;
  return (
    <span className={cn(days < 0 ? "text-rose-700" : "text-ink-muted", "text-[13px]", className)}>
      {days === 0 ? t("today") : days > 0 ? t("inDays", { n: days }) : t("late", { n: -days })}
    </span>
  );
}

/** M42: the booking page's possession and handover panel. */
export function PossessionPanel({ d, today }: { d: PossessionData; today: string }) {
  const t = useTranslations("possession");
  const tr = useTranslations("possession.rooms");
  const tc = useTranslations("possession.checklist");
  const ts = useTranslations("possession.snagStatus");
  const { run, pending, error } = useRun();
  const [editing, setEditing] = useState(false);
  const [handing, setHanding] = useState(false);
  const [room, setRoom] = useState<SnagRoom>("kitchen");
  const [text, setText] = useState("");
  const manage = d.can.manage;
  const pct = Math.round((d.progress.done / d.progress.total) * 100);

  const dates: [string, string | null][] = [
    [t("dates.possession"), d.possessionOn],
    [t("dates.offer"), d.offerOn],
    [t("dates.inspection"), d.inspectionOn],
    [t("dates.handedOver"), d.handedOverOn],
  ];

  return (
    <section className="glass-shine rounded-[var(--radius-card)] p-5" data-testid="possession">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-brand-900 flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            <KeyRound className="text-brand-600 size-5" aria-hidden /> {t("title")}
          </h2>
          <p className="mt-1 flex flex-wrap items-center gap-2">
            <PossessionStatusChip status={d.status} />
            {d.status !== "handed_over" ? <DaysLeft days={d.daysLeft} /> : null}
          </p>
        </div>
        {manage ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
              <Pencil aria-hidden /> {t("edit")}
            </Button>
            {d.handedOverOn ? null : (
              <Button size="sm" onClick={() => setHanding(true)} data-testid="hand-over">
                <KeyRound aria-hidden /> {t("handOver")}
              </Button>
            )}
          </div>
        ) : null}
      </div>
      {error ? (
        <Alert tone="error" className="mb-3">
          {error}
        </Alert>
      ) : null}

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {dates.map(([label, v]) => (
          <div key={label} className="glass-inset rounded-2xl p-3">
            <dt className="text-ink-muted text-[11px]">{label}</dt>
            <dd className="text-ink mt-0.5 text-[14px] font-medium tabular-nums">
              {v ? formatDate(v) : "—"}
            </dd>
          </div>
        ))}
      </dl>

      {d.handedOverOn ? (
        <div
          className="bg-brand-50 text-brand-900 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-[13px]"
          data-testid="handed-over"
        >
          <span className="flex items-center gap-2">
            <CircleCheck className="text-brand-600 size-4" aria-hidden />
            {t("handedOverLine", {
              date: formatDate(d.handedOverOn),
              by: d.handedOverByName ?? "—",
              keys: d.keysCount ?? 0,
            })}
          </span>
          {manage ? (
            <Button
              variant="ghost"
              size="sm"
              loading={pending}
              onClick={() =>
                confirm(t("undoConfirm")) &&
                run(() => possessionUndoAction({ bookingId: d.bookingId }))
              }
            >
              <RotateCcw aria-hidden /> {t("undo")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {d.notes ? (
        <p className="text-ink-soft mt-3 text-[13px] whitespace-pre-line">{d.notes}</p>
      ) : null}

      <div className="mt-5 grid gap-6">
        <div>
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h3 className="text-ink text-[15px] font-semibold">{t("checklistTitle")}</h3>
            <span className="text-ink-muted text-[12px] tabular-nums">
              {t("progress", { done: d.progress.done, total: d.progress.total })}
            </span>
          </div>
          <div
            className="bg-brand-50 mb-3 h-2 overflow-hidden rounded-full"
            role="progressbar"
            aria-label={t("checklistTitle")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
          >
            <div className="bg-brand-600 h-full rounded-full" style={{ width: `${pct}%` }} />
          </div>
          <ul className="space-y-1" data-testid="checklist">
            {CHECKLIST_ITEMS.map((item) => {
              const done = d.checklist[item];
              return (
                <li key={item}>
                  <button
                    type="button"
                    disabled={!manage || pending || (item === "keys" && !!d.handedOverOn)}
                    aria-pressed={!!done}
                    onClick={() =>
                      run(() =>
                        possessionChecklistAction({
                          bookingId: d.bookingId,
                          item,
                          doneOn: done ? null : today,
                        }),
                      )
                    }
                    className="hover:bg-brand-50 focus-visible:ring-brand-600 flex min-h-10 w-full items-center gap-3 rounded-xl px-2 text-left text-[14px] focus-visible:ring-2 focus-visible:outline-none disabled:cursor-default disabled:hover:bg-transparent"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "flex size-5 shrink-0 items-center justify-center rounded-md border",
                        done ? "bg-brand-600 border-brand-600 text-white" : "border-line bg-white",
                      )}
                    >
                      {done ? <Check className="size-3.5" /> : null}
                    </span>
                    <span className={cn("flex-1", done ? "text-ink" : "text-ink-soft")}>
                      {tc(item)}
                    </span>
                    {done ? (
                      <span className="text-ink-muted text-[12px] tabular-nums">
                        {formatDate(done)}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div>
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h3 className="text-ink flex items-center gap-2 text-[15px] font-semibold">
              <Wrench className="text-brand-600 size-4" aria-hidden /> {t("snagsTitle")}
            </h3>
            <span className="text-ink-muted text-[12px]">
              {t("snagsOpen", { n: d.openSnags, total: d.snags.length })}
            </span>
          </div>
          {d.snags.length ? (
            <ul className="divide-line divide-y" data-testid="snags">
              {d.snags.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-wrap items-start gap-2 py-2.5"
                  data-testid="snag"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-ink text-[14px]">{s.description}</p>
                    <p className="text-ink-muted mt-0.5 text-[12px]">
                      {tr(s.room)} ·{" "}
                      {s.source === "buyer" ? t("fromBuyer") : (s.reportedByName ?? "—")}
                      {s.fixedOn ? ` · ${t("fixedOn", { date: formatDate(s.fixedOn) })}` : ""}
                    </p>
                  </div>
                  <StatusChip tone={SNAG_TONE[s.status]}>{ts(s.status)}</StatusChip>
                  {manage ? (
                    <div className="flex shrink-0 gap-1">
                      {s.status === "open" ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={pending}
                          onClick={() =>
                            run(() => snagStatusAction({ snagId: s.id, status: "fixed" }))
                          }
                        >
                          <Check aria-hidden /> {t("markFixed")}
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={pending}
                          onClick={() =>
                            run(() => snagStatusAction({ snagId: s.id, status: "open" }))
                          }
                        >
                          <RotateCcw aria-hidden /> {t("reopen")}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        aria-label={t("deleteSnag")}
                        onClick={() =>
                          confirm(t("deleteConfirm")) &&
                          run(() => snagDeleteAction({ snagId: s.id }))
                        }
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-muted glass-inset rounded-xl p-3 text-[13px]">{t("noSnags")}</p>
          )}
          {manage ? (
            <form
              className="mt-3 grid gap-2 sm:grid-cols-[9rem_1fr_auto]"
              onSubmit={(e) => {
                e.preventDefault();
                run(
                  () => snagAddAction({ bookingId: d.bookingId, room, description: text }),
                  () => setText(""),
                );
              }}
            >
              <Select
                aria-label={t("room")}
                value={room}
                onChange={(e) => setRoom(e.target.value as SnagRoom)}
              >
                {SNAG_ROOMS.map((r) => (
                  <option key={r} value={r}>
                    {tr(r)}
                  </option>
                ))}
              </Select>
              <Input
                aria-label={t("snagText")}
                placeholder={t("snagPlaceholder")}
                maxLength={500}
                required
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <Button type="submit" variant="secondary" loading={pending}>
                <Plus aria-hidden /> {t("addSnag")}
              </Button>
            </form>
          ) : null}
        </div>
      </div>

      {editing ? <EditDialog d={d} onOpenChange={(o) => !o && setEditing(false)} /> : null}
      {handing ? (
        <HandOverDialog d={d} today={today} onOpenChange={(o) => !o && setHanding(false)} />
      ) : null}
    </section>
  );
}

function EditDialog({
  d,
  onOpenChange,
}: {
  d: PossessionData;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("possession");
  const { run, pending, error, fieldErr } = useRun();
  const [f, setF] = useState({
    possessionOn: d.possessionOn ?? "",
    offerOn: d.offerOn ?? "",
    inspectionOn: d.inspectionOn ?? "",
    notes: d.notes ?? "",
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("editTitle")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                possessionSaveAction({
                  bookingId: d.bookingId,
                  possessionOn: f.possessionOn || null,
                  offerOn: f.offerOn || null,
                  inspectionOn: f.inspectionOn || null,
                  notes: f.notes.trim() || null,
                }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field
            label={t("dates.possession")}
            htmlFor="ps-on"
            hint={t("possessionHint")}
            error={fieldErr("possessionOn")}
          >
            <Input
              id="ps-on"
              type="date"
              value={f.possessionOn}
              onChange={(e) => setF({ ...f, possessionOn: e.target.value })}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("dates.offer")} htmlFor="ps-offer" error={fieldErr("offerOn")}>
              <Input
                id="ps-offer"
                type="date"
                value={f.offerOn}
                onChange={(e) => setF({ ...f, offerOn: e.target.value })}
              />
            </Field>
            <Field label={t("dates.inspection")} htmlFor="ps-insp" error={fieldErr("inspectionOn")}>
              <Input
                id="ps-insp"
                type="date"
                value={f.inspectionOn}
                onChange={(e) => setF({ ...f, inspectionOn: e.target.value })}
              />
            </Field>
          </div>
          <Field label={t("notes")} htmlFor="ps-notes" error={fieldErr("notes")}>
            <Textarea
              id="ps-notes"
              maxLength={2000}
              value={f.notes}
              onChange={(e) => setF({ ...f, notes: e.target.value })}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function HandOverDialog({
  d,
  today,
  onOpenChange,
}: {
  d: PossessionData;
  today: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("possession");
  const { run, pending, error, fieldErr } = useRun();
  const [on, setOn] = useState(today);
  const [keys, setKeys] = useState("2");
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("handOverTitle")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                possessionHandOverAction({
                  bookingId: d.bookingId,
                  handedOverOn: on,
                  keysCount: keys === "" ? null : Number(keys),
                }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          {d.openSnags ? (
            <Alert tone="info">{t("openSnagsWarning", { n: d.openSnags })}</Alert>
          ) : null}
          <p className="text-ink-soft text-[14px]">{t("handOverBody")}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("handOverDate")} htmlFor="ho-date" error={fieldErr("handedOverOn")}>
              <Input
                id="ho-date"
                type="date"
                required
                max={today}
                value={on}
                onChange={(e) => setOn(e.target.value)}
              />
            </Field>
            <Field label={t("keys")} htmlFor="ho-keys" error={fieldErr("keysCount")}>
              <Input
                id="ho-keys"
                type="number"
                min={0}
                max={50}
                value={keys}
                onChange={(e) => setKeys(e.target.value)}
              />
            </Field>
          </div>
          <Button type="submit" className="w-full" loading={pending}>
            <KeyRound aria-hidden /> {t("confirmHandOver")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
