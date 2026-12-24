"use client";
import {
  ArrowRight,
  BellRing,
  Clock,
  ExternalLink,
  Moon,
  Phone,
  PhoneCall,
  PhoneIncoming,
  RotateCcw,
  Sparkles,
  TimerReset,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useActivityLabel } from "@/components/leads/activity-label";
import { useRun } from "@/components/crm/use-run";
import { ScoreChip } from "@/components/scores/score";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import {
  queueLogAction,
  queueSettingsAction,
  queueSkipAction,
  queueUnskipAction,
} from "@/server/actions/call-queue";
import { startCallAction } from "@/server/actions/followups";
import type { CallQueueData, CallTeamData } from "@/server/queries/call-queue";
import { cn } from "@/lib/cn";
import { CALLBACK_PRESETS, type CallbackPreset, type QueueBucket } from "@/lib/call-queue";
import { CALL_OUTCOMES, type CallOutcome } from "@/lib/followup-options";
import { formatBhk, formatBudget, formatDate, formatDateTime, formatTime } from "@/lib/format";
import type { ScoreBand } from "@/lib/lead-score";

export const BUCKET_TONE: Record<QueueBucket, ChipTone> = {
  callback: "amber",
  new: "sky",
  retry: "orange",
  quiet: "violet",
};
const BUCKET_ICON = { callback: BellRing, new: Sparkles, retry: RotateCcw, quiet: Moon } as const;

/** "Call-back due", "New lead"… with its icon, so the colour is never the only signal. */
export function BucketChip({ bucket }: { bucket: QueueBucket }) {
  const t = useTranslations("calls.bucket");
  const Icon = BUCKET_ICON[bucket];
  return (
    <StatusChip tone={BUCKET_TONE[bucket]} dot={false}>
      <Icon className="size-3.5" aria-hidden /> {t(bucket)}
    </StatusChip>
  );
}

const OUTCOME_TONE: Partial<Record<CallOutcome, string>> = {
  interested: "data-[on=true]:border-emerald-600 data-[on=true]:bg-emerald-50",
  visit_planned: "data-[on=true]:border-violet-600 data-[on=true]:bg-violet-50",
  call_back: "data-[on=true]:border-amber-500 data-[on=true]:bg-amber-50",
  not_interested: "data-[on=true]:border-rose-500 data-[on=true]:bg-rose-50",
};

// ---- My queue -------------------------------------------------------------------------------------

export function CallQueue({ d }: { d: CallQueueData }) {
  const t = useTranslations("calls");
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0">
        {d.lead ? <QueueLead key={d.lead.id} d={d} /> : <AllCaughtUp d={d} />}
      </div>
      <aside className="space-y-4" aria-label={t("waiting")}>
        <TodayTiles d={d.today} />
        <Card>
          <CardBody className="space-y-3 p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-brand-900 text-[15px] font-semibold">{t("waiting")}</h2>
              <span className="text-ink-muted text-[12px]">
                {t("waitingTotal", { n: d.total })}
              </span>
            </div>
            <ul className="space-y-1.5" data-testid="queue-counts">
              {(Object.keys(d.counts) as QueueBucket[]).map((b) => (
                <li key={b} className="flex items-center justify-between gap-2 text-[14px]">
                  <BucketChip bucket={b} />
                  <span className="text-ink font-semibold tabular-nums">{d.counts[b]}</span>
                </li>
              ))}
            </ul>
            {d.upNext.length ? (
              <div className="border-line border-t pt-3">
                <h3 className="text-ink-muted mb-1.5 text-[12px] font-medium uppercase">
                  {t("upNext")}
                </h3>
                <ol className="space-y-1 text-[13px]">
                  {d.upNext.map((u) => (
                    <li key={u.id} className="flex items-center justify-between gap-2">
                      <span className="text-ink-soft truncate">{u.name}</span>
                      <span className="text-ink-muted shrink-0 text-[12px]">
                        {t(`bucket.${u.bucket}`)}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
            {d.skipped ? <BringBack n={d.skipped} /> : null}
          </CardBody>
        </Card>
      </aside>
    </div>
  );
}

function TodayTiles({ d }: { d: CallQueueData["today"] }) {
  const t = useTranslations("calls.today");
  const tiles = [
    { label: t("calls"), value: String(d.calls) },
    { label: t("reached"), value: String(d.reached) },
    { label: t("interested"), value: String(d.interested) },
    { label: t("talk"), value: t("talkValue", { n: d.talkMinutes }) },
  ];
  return (
    <Card data-testid="calls-today">
      <CardBody className="p-5">
        <h2 className="text-brand-900 mb-3 text-[15px] font-semibold">{t("title")}</h2>
        <dl className="grid grid-cols-2 gap-3">
          {tiles.map((x) => (
            <div key={x.label} className="glass-inset rounded-xl p-3">
              <dt className="text-ink-muted text-[12px]">{x.label}</dt>
              <dd className="text-kpi text-brand-900 font-semibold tabular-nums">{x.value}</dd>
            </div>
          ))}
        </dl>
      </CardBody>
    </Card>
  );
}

function BringBack({ n }: { n: number }) {
  const t = useTranslations("calls");
  const { run, pending } = useRun();
  return (
    <div className="border-line flex items-center justify-between gap-2 border-t pt-3 text-[13px]">
      <span className="text-ink-muted">{t("skipped", { n })}</span>
      <Button
        size="sm"
        variant="ghost"
        loading={pending}
        onClick={() => run(() => queueUnskipAction({}))}
      >
        <TimerReset aria-hidden /> {t("bringBack")}
      </Button>
    </div>
  );
}

function AllCaughtUp({ d }: { d: CallQueueData }) {
  const t = useTranslations("calls");
  return (
    <section
      className="glass-shine flex flex-col items-center rounded-[var(--radius-card)] px-6 py-14 text-center"
      data-testid="queue-done"
    >
      <span className="bg-brand-50 text-brand-700 mb-4 grid size-14 place-items-center rounded-full">
        <PhoneIncoming className="size-6" aria-hidden />
      </span>
      <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("doneTitle")}</h2>
      <p className="text-ink-muted mt-1 max-w-md text-[14px]">{t("doneBody")}</p>
      {d.skipped ? (
        <div className="mt-4">
          <BringBack n={d.skipped} />
        </div>
      ) : null}
    </section>
  );
}

function QueueLead({ d }: { d: CallQueueData }) {
  const t = useTranslations("calls");
  const tc = useTranslations("followups.call");
  const ts = useTranslations("leads.sources");
  const label = useActivityLabel();
  const l = d.lead!;
  const call = useRun();
  const save = useRun();
  const skip = useRun();
  const [callId, setCallId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [note, setNote] = useState("");
  const [minutes, setMinutes] = useState("");
  const [preset, setPreset] = useState<CallbackPreset | "custom" | null>(null);
  const [customAt, setCustomAt] = useState("");
  const bridge = d.mode === "bridge";
  const needsCallback = outcome === "call_back";
  const reason =
    l.bucket === "callback" && l.callbackAt
      ? t("reason.callback", { time: formatDateTime(l.callbackAt) })
      : l.bucket === "new"
        ? t("reason.new", { date: formatDateTime(l.createdAt) })
        : l.bucket === "retry" && l.lastCallAt
          ? t("reason.retry", {
              n: l.tryNo,
              max: d.settings.maxTries,
              time: formatDateTime(l.lastCallAt),
            })
          : t("reason.quiet", { date: formatDate(l.lastActivityAt) });
  const budget = formatBudget(l.budgetMinPaise, l.budgetMaxPaise, l.purpose);
  const wants = [
    l.bhk.length ? formatBhk(l.bhk) : null,
    l.localities.slice(0, 3).join(", ") || null,
  ]
    .filter(Boolean)
    .join(" · ");

  const submit = () => {
    if (!outcome) return;
    save.run(() =>
      queueLogAction({
        leadId: l.id,
        callId,
        outcome,
        note: note.trim() || null,
        durationMinutes: minutes.trim() ? Number(minutes) : null,
        callback:
          preset === "custom" ? (customAt ? { at: customAt } : null) : preset ? { preset } : null,
      }),
    );
  };

  return (
    <section
      className="glass-shine rounded-[var(--radius-card)] p-5 sm:p-6"
      data-testid="queue-lead"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <BucketChip bucket={l.bucket} />
            <StatusChip tone={l.stage.tone as ChipTone}>{l.stage.name}</StatusChip>
            {l.score ? <ScoreChip score={l.score.score} band={l.score.band as ScoreBand} /> : null}
          </div>
          <h2 className="text-brand-900 text-2xl font-semibold tracking-tight">{l.name}</h2>
          <p className="text-ink-muted mt-0.5 flex items-center gap-1.5 text-[13px]">
            <Clock className="size-3.5" aria-hidden /> {reason}
          </p>
        </div>
        <Link
          href={`/leads/${l.id}`}
          className={buttonVariants({ variant: "ghost", size: "sm" })}
          target="_blank"
          rel="noopener"
        >
          <ExternalLink aria-hidden /> {t("openLead")}
        </Link>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-2 text-[14px] sm:gap-3">
        <Info label={t("phone")}>
          <span className="tabular-nums">{l.phone?.display ?? "—"}</span>
        </Info>
        <Info label={t("source")}>
          {ts(l.source)}
          {l.subSource ? <span className="text-ink-muted"> · {l.subSource}</span> : null}
        </Info>
        <Info label={t("budget")}>
          <span className="text-price font-semibold">{budget || "—"}</span>
        </Info>
        <Info label={t("wants")}>{wants || "—"}</Info>
      </dl>

      {/* Calling */}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        {call.error ? <Alert tone="error">{call.error}</Alert> : null}
        {bridge && d.myPhone ? (
          <Button
            size="lg"
            onClick={() =>
              call.run(async () => {
                const r = await startCallAction({ leadId: l.id });
                if (r.ok) setCallId(r.data.id);
                return r;
              })
            }
            disabled={call.pending || !!callId}
          >
            <PhoneCall aria-hidden /> {call.pending ? t("calling") : t("callNow")}
          </Button>
        ) : null}
        {l.phone?.tel ? (
          <Button asChild size="lg" variant={bridge && d.myPhone ? "secondary" : "primary"}>
            <a href={`tel:${l.phone.tel}`}>
              <Phone aria-hidden /> {t("callFromPhone")}
            </a>
          </Button>
        ) : null}
        {callId ? <p className="text-ink-soft text-[13px]">{t("ringing")}</p> : null}
        {bridge && !d.myPhone ? (
          <p className="text-ink-muted text-[13px]">
            {t("needPhone")}{" "}
            <Link
              href="/settings/security"
              className="tap-area text-brand-800 font-medium hover:underline"
            >
              {t("setPhone")}
            </Link>
          </p>
        ) : null}
        {!bridge && !l.phone?.tel ? (
          <p className="text-ink-muted text-[13px]">{t("noCalling")}</p>
        ) : null}
      </div>

      {/* Outcome */}
      <form
        className="border-line mt-6 space-y-4 border-t pt-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <fieldset>
          <legend className="text-brand-900 mb-2 text-[15px] font-semibold">
            {t("howDidItGo")}
          </legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup">
            {CALL_OUTCOMES.map((o) => (
              <button
                key={o}
                type="button"
                role="radio"
                aria-checked={outcome === o}
                data-on={outcome === o}
                onClick={() => {
                  setOutcome(o);
                  if (o === "call_back" && !preset) setPreset("evening");
                }}
                className={cn(
                  "border-line text-ink focus-visible:ring-brand-600 min-h-11 rounded-xl border bg-white px-3 text-[13px] font-medium transition focus-visible:ring-2 focus-visible:outline-none active:scale-[0.98] motion-reduce:transition-none",
                  "data-[on=true]:border-brand-600 data-[on=true]:bg-brand-50",
                  OUTCOME_TONE[o],
                )}
              >
                {tc(`outcomes.${o}`)}
              </button>
            ))}
          </div>
          {save.fieldErr("outcome") ? (
            <p className="mt-1 text-[12px] text-rose-700">{save.fieldErr("outcome")}</p>
          ) : null}
        </fieldset>

        {outcome && outcome !== "wrong_number" ? (
          <fieldset>
            <legend className="text-ink-soft mb-1.5 text-[13px] font-medium">
              {t("callBack")}
            </legend>
            <div className="flex flex-wrap gap-2">
              {[...CALLBACK_PRESETS, "custom" as const].map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={preset === p}
                  onClick={() => setPreset(preset === p && !needsCallback ? null : p)}
                  className={cn(
                    "focus-visible:ring-brand-600 h-10 rounded-full border px-4 text-[13px] font-medium focus-visible:ring-2 focus-visible:outline-none",
                    preset === p
                      ? "bg-brand-900 border-brand-900 text-white"
                      : "border-line text-ink-soft bg-white",
                  )}
                >
                  {t(`presets.${p}`)}
                </button>
              ))}
            </div>
            {preset === "custom" ? (
              <div className="mt-2 max-w-xs">
                <Field label={t("callBackAt")} htmlFor="cq-at" error={save.fieldErr("callback")}>
                  <Input
                    id="cq-at"
                    type="datetime-local"
                    value={customAt}
                    onChange={(e) => setCustomAt(e.target.value)}
                  />
                </Field>
              </div>
            ) : save.fieldErr("callback") ? (
              <p className="mt-1 text-[12px] text-rose-700">{save.fieldErr("callback")}</p>
            ) : null}
          </fieldset>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
          <Field label={t("note")} htmlFor="cq-note" error={save.fieldErr("note")}>
            <Textarea
              id="cq-note"
              rows={2}
              maxLength={1000}
              placeholder={t("notePlaceholder")}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          <Field label={t("minutes")} htmlFor="cq-min" error={save.fieldErr("durationMinutes")}>
            <Input
              id="cq-min"
              inputMode="numeric"
              value={minutes}
              onChange={(e) => setMinutes(e.target.value.replace(/\D/g, "").slice(0, 3))}
            />
          </Field>
        </div>
        {save.error ? <Alert tone="error">{save.error}</Alert> : null}
        {skip.error ? <Alert tone="error">{skip.error}</Alert> : null}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-1">
            <span className="text-ink-muted mr-1 text-[13px]">{t("skip")}:</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={skip.pending}
              onClick={() => skip.run(() => queueSkipAction({ leadId: l.id, reason: "later" }))}
            >
              {t("skipLater")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={skip.pending}
              onClick={() => skip.run(() => queueSkipAction({ leadId: l.id, reason: "tomorrow" }))}
            >
              {t("skipTomorrow")}
            </Button>
          </div>
          <Button
            type="submit"
            size="lg"
            loading={save.pending}
            disabled={
              !outcome || (needsCallback && (!preset || (preset === "custom" && !customAt)))
            }
          >
            {t("saveNext")} <ArrowRight aria-hidden />
          </Button>
        </div>
      </form>

      <div className="border-line mt-6 border-t pt-4">
        <h3 className="text-ink-muted mb-2 text-[12px] font-medium uppercase">{t("recent")}</h3>
        {d.recent.length ? (
          <ul className="space-y-2" data-testid="queue-recent">
            {d.recent.map((a) => (
              <li key={a.id} className="text-[13px]">
                <p className="text-ink">{label(a.kind, a.data)}</p>
                {a.note ? <p className="text-ink-soft line-clamp-2">{a.note.body}</p> : null}
                <p className="text-ink-muted text-[12px]">
                  {formatDate(a.at)}, {formatTime(a.at)}
                  {a.actorName ? ` · ${a.actorName}` : ""}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-muted text-[13px]">{t("noRecent")}</p>
        )}
      </div>
    </section>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="glass-inset rounded-xl px-3 py-2">
      <dt className="text-ink-muted text-[12px]">{label}</dt>
      <dd className="text-ink mt-0.5 min-w-0 break-words">{children}</dd>
    </div>
  );
}

// ---- Team today (managers) ------------------------------------------------------------------------

export function CallTeam({
  d,
  settings,
}: {
  d: CallTeamData;
  settings: CallQueueData["settings"] | null;
}) {
  const t = useTranslations("calls.team");
  return (
    <div className="space-y-5">
      <section className="rounded-[var(--radius-card)] border border-white/70 bg-white p-5">
        <h2 className="text-brand-900 mb-3 text-xl font-semibold tracking-tight">{t("title")}</h2>
        {d.rows.length === 0 ? (
          <p className="text-ink-muted text-[14px]">{t("empty")}</p>
        ) : (
          <>
            <table className="hidden w-full text-[14px] md:table" data-testid="calls-team">
              <thead>
                <tr className="text-ink-muted border-line border-b text-left text-[12px] uppercase">
                  <th className="py-2 pr-3 font-medium">{t("person")}</th>
                  {(["calls", "reached", "interested", "visits", "callbacks", "talk"] as const).map(
                    (k) => (
                      <th key={k} className="py-2 pr-3 text-right font-medium">
                        {t(k)}
                      </th>
                    ),
                  )}
                  <th className="py-2 text-right font-medium">{t("last")}</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr key={r.userId} className="border-line border-b last:border-0">
                    <td className="text-ink py-2.5 pr-3 font-medium">{r.name}</td>
                    <td className="text-brand-900 py-2.5 pr-3 text-right font-semibold tabular-nums">
                      {r.calls}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{r.reached}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{r.interested}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{r.visits}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{r.callbacks}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {t("minutes", { n: r.talkMinutes })}
                    </td>
                    <td className="text-ink-muted py-2.5 text-right text-[13px]">
                      {r.lastCallAt ? formatTime(r.lastCallAt) : t("none")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-line divide-y md:hidden">
              {d.rows.map((r) => (
                <li key={r.userId} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-ink flex items-center gap-1.5 font-medium">
                      <UserRound className="text-ink-muted size-4" aria-hidden /> {r.name}
                    </p>
                    <p className="text-ink-muted text-[12px]">
                      {t("reached")} {r.reached} · {t("interested")} {r.interested} ·{" "}
                      {t("minutes", { n: r.talkMinutes })}
                    </p>
                  </div>
                  <span className="text-kpi text-brand-900 font-semibold tabular-nums">
                    {r.calls}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {settings ? <QueueRules s={settings} /> : null}
    </div>
  );
}

function QueueRules({ s }: { s: CallQueueData["settings"] }) {
  const t = useTranslations("calls.settings");
  const { run, pending, error, fieldErr } = useRun();
  const [f, setF] = useState({
    retryMinutes: String(s.retryMinutes),
    maxTries: String(s.maxTries),
    quietDays: String(s.quietDays),
  });
  const [saved, setSaved] = useState(false);
  const num = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF({ ...f, [k]: e.target.value.replace(/\D/g, "").slice(0, 4) });
  return (
    <section className="glass-shine rounded-[var(--radius-card)] p-5" data-testid="queue-rules">
      <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
      <p className="text-ink-muted mt-0.5 mb-3 text-[13px]">{t("body")}</p>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setSaved(false);
          run(
            () =>
              queueSettingsAction({
                retryMinutes: Number(f.retryMinutes),
                maxTries: Number(f.maxTries),
                quietDays: Number(f.quietDays),
              }),
            () => setSaved(true),
          );
        }}
      >
        {error ? <Alert tone="error">{error}</Alert> : null}
        {saved ? <Alert tone="success">{t("saved")}</Alert> : null}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t("retry")} htmlFor="qr-retry" error={fieldErr("retryMinutes")}>
            <Input
              id="qr-retry"
              inputMode="numeric"
              value={f.retryMinutes}
              onChange={num("retryMinutes")}
            />
          </Field>
          <Field label={t("tries")} htmlFor="qr-tries" error={fieldErr("maxTries")}>
            <Input
              id="qr-tries"
              inputMode="numeric"
              value={f.maxTries}
              onChange={num("maxTries")}
            />
          </Field>
          <Field label={t("quiet")} htmlFor="qr-quiet" error={fieldErr("quietDays")}>
            <Input
              id="qr-quiet"
              inputMode="numeric"
              value={f.quietDays}
              onChange={num("quietDays")}
            />
          </Field>
        </div>
        <Button type="submit" loading={pending}>
          {t("save")}
        </Button>
      </form>
    </section>
  );
}
