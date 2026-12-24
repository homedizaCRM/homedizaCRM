"use client";
import { CalendarCheck2, Copy, Handshake, IndianRupee, Target, Trophy } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { typedAmount } from "@/components/inventory/dialogs";
import { useRun } from "@/components/crm/use-run";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/cn";
import { formatDate, formatINR, formatINRFull, formatMonth } from "@/lib/format";
import { pct, type IncentiveStatus } from "@/lib/target-options";
import {
  approveIncentivesAction,
  cancelIncentiveAction,
  copyTargetsAction,
  payIncentiveAction,
  saveIncentivePlanAction,
  setTargetAction,
  workOutIncentivesAction,
} from "@/server/actions/targets";
import type { IncentivesData, TeamBoardData } from "@/server/queries/targets";

type Row = TeamBoardData["rows"][number];

/** A thin progress bar with its numbers as text, so the bar is never the only signal. */
export function Progress({
  label,
  done,
  target,
  format = (n) => String(n),
  onDark = false,
}: {
  label: string;
  done: number | bigint;
  target: number | bigint | null;
  format?: (n: number | bigint) => string;
  /** On the dark band (Today's headline): mint fill, light text. */
  onDark?: boolean;
}) {
  const t = useTranslations("team");
  const p = target === null ? null : pct(done, target);
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2 text-[12px]">
        <span className={onDark ? "text-white/70" : "text-ink-muted"}>{label}</span>
        <span className={cn("font-medium tabular-nums", onDark ? "text-white" : "text-ink")}>
          {target !== null && p !== null
            ? t("ofTarget", { done: format(done), target: format(target) })
            : format(done)}
        </span>
      </div>
      <div
        className={cn(
          "mt-1 h-1.5 overflow-hidden rounded-full",
          onDark ? "bg-white/10" : "bg-brand-100",
        )}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={p === null ? undefined : Math.min(p, 100)}
        aria-valuetext={p === null ? t("noTarget") : t("percent", { n: p })}
      >
        {p !== null ? (
          <div
            className={cn(
              "h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none",
              onDark ? "bg-mint" : p >= 100 ? "bg-brand-600" : "bg-brand-500",
            )}
            style={{ width: `${Math.min(p, 100)}%` }}
          />
        ) : null}
      </div>
    </div>
  );
}

function rankTone(i: number): string {
  return i === 0 ? "bg-brand-900 text-white" : "bg-brand-50 text-brand-900";
}

export function TeamBoard({ data }: { data: TeamBoardData }) {
  const t = useTranslations("team");
  const tr = useTranslations("roles");
  const { run, pending, error } = useRun();
  const [editing, setEditing] = useState<Row | null>(null);
  const [copied, setCopied] = useState<number | null>(null);
  return (
    <>
      {data.can.setTargets ? (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Button
            variant="secondary"
            loading={pending}
            onClick={() =>
              run(() =>
                copyTargetsAction({ month: data.month }).then((r) => {
                  if (r.ok) setCopied(r.data.copied);
                  return r;
                }),
              )
            }
          >
            <Copy aria-hidden /> {t("copyLast")}
          </Button>
          {copied !== null ? (
            <span className="text-ink-soft text-[13px]" role="status">
              {t("copied", { n: copied })}
            </span>
          ) : null}
          {error ? <Alert tone="error">{error}</Alert> : null}
        </div>
      ) : null}
      {!data.rows.length ? (
        <p className="glass-inset text-ink-muted rounded-xl p-4 text-[14px]">{t("nobody")}</p>
      ) : (
        <ol className="grid gap-3" data-testid="team-board">
          {data.rows.map((r, i) => (
            <li
              key={r.userId}
              className={cn(
                "glass-shine rounded-[var(--radius-card)] p-4 sm:p-5",
                r.me && "ring-brand-600/40 ring-2",
              )}
              data-testid="team-row"
            >
              <div className="flex flex-wrap items-center gap-3">
                <span
                  className={cn(
                    "inline-flex size-9 shrink-0 items-center justify-center rounded-full text-[14px] font-semibold",
                    rankTone(i),
                  )}
                  aria-label={t("rank", { n: i + 1 })}
                >
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-ink font-semibold">
                    {r.name}
                    {r.me ? (
                      <span className="text-ink-muted font-normal"> · {t("you")}</span>
                    ) : null}
                  </p>
                  <p className="text-ink-muted text-[12px]">{tr(r.role)}</p>
                </div>
                {r.incentivePaise !== null && r.incentivePaise > 0n ? (
                  <StatusChip tone="emerald">
                    {t("incentiveChip", { amount: formatINR(r.incentivePaise) })}
                  </StatusChip>
                ) : null}
                {data.can.setTargets ? (
                  <Button
                    variant="secondary"
                    onClick={() => setEditing(r)}
                    aria-label={t("setTargetFor", { name: r.name })}
                  >
                    <Target aria-hidden /> {r.target ? t("editTarget") : t("setTarget")}
                  </Button>
                ) : null}
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-3">
                <Progress
                  label={t("metric.visits")}
                  done={r.visits}
                  target={r.target?.visits || null}
                />
                <Progress
                  label={t("metric.bookings")}
                  done={r.bookings}
                  target={r.target?.bookings || null}
                />
                <Progress
                  label={t("metric.value")}
                  done={r.valuePaise}
                  target={r.target && r.target.valuePaise > 0n ? r.target.valuePaise : null}
                  format={(n) => formatINR(BigInt(n))}
                />
              </div>
            </li>
          ))}
        </ol>
      )}
      {editing ? (
        <TargetDialog
          row={editing}
          month={data.month}
          onOpenChange={(o) => !o && setEditing(null)}
        />
      ) : null}
    </>
  );
}

function TargetDialog({
  row,
  month,
  onOpenChange,
}: {
  row: Row;
  month: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("team");
  const { run, pending, error, fieldErr } = useRun();
  const [f, setF] = useState({
    visits: String(row.target?.visits ?? ""),
    bookings: String(row.target?.bookings ?? ""),
    value: row.target && row.target.valuePaise > 0n ? typedAmount(row.target.valuePaise) : "",
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("targetTitle", { name: row.name, month: formatMonth(month) })}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => setTargetAction({ userId: row.userId, month, ...f }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("metric.visits")} htmlFor="tg-visits" error={fieldErr("visits")}>
              <Input
                id="tg-visits"
                inputMode="numeric"
                value={f.visits}
                onChange={(e) => setF({ ...f, visits: e.target.value })}
              />
            </Field>
            <Field label={t("metric.bookings")} htmlFor="tg-bookings" error={fieldErr("bookings")}>
              <Input
                id="tg-bookings"
                inputMode="numeric"
                value={f.bookings}
                onChange={(e) => setF({ ...f, bookings: e.target.value })}
              />
            </Field>
            <Field label={t("metric.value")} htmlFor="tg-value" error={fieldErr("value")}>
              <Input
                id="tg-value"
                inputMode="decimal"
                placeholder="5 Cr"
                value={f.value}
                onChange={(e) => setF({ ...f, value: e.target.value })}
              />
            </Field>
          </div>
          <p className="text-ink-muted text-[13px]">{t("targetHint")}</p>
          <Button type="submit" className="w-full" loading={pending}>
            {t("saveTarget")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** "Your month" on Today: the signed-in member's own progress against their target. */
export function MyMonth({
  row,
  month,
  onDark = false,
}: {
  row: Row;
  month: string;
  /** M41: shown inside Today's dark headline band. */
  onDark?: boolean;
}) {
  const t = useTranslations("team");
  const body = (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          className={cn(
            "flex items-center gap-2 font-semibold tracking-tight",
            onDark ? "text-[15px] text-white" : "text-brand-900 text-xl",
          )}
        >
          <Trophy className={cn("size-5", onDark ? "text-mint" : "text-brand-600")} aria-hidden />{" "}
          {t("myMonth", { month: formatMonth(month) })}
        </h2>
        <Link
          href="/team"
          className={cn(
            "focus-visible:ring-brand-600 inline-flex min-h-10 items-center rounded-xl text-[13px] font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none",
            onDark ? "text-mint hover:text-white" : "text-brand-800 hover:text-brand-900",
          )}
        >
          {t("seeTeam")}
        </Link>
      </div>
      <div className={cn("grid gap-4", onDark ? undefined : "sm:grid-cols-3")}>
        <Progress
          onDark={onDark}
          label={t("metric.visits")}
          done={row.visits}
          target={row.target?.visits || null}
        />
        <Progress
          onDark={onDark}
          label={t("metric.bookings")}
          done={row.bookings}
          target={row.target?.bookings || null}
        />
        <Progress
          onDark={onDark}
          label={t("metric.value")}
          done={row.valuePaise}
          target={row.target && row.target.valuePaise > 0n ? row.target.valuePaise : null}
          format={(n) => formatINR(BigInt(n))}
        />
      </div>
      {row.incentivePaise !== null && row.incentivePaise > 0n ? (
        <p className={cn("mt-3 text-[13px]", onDark ? "text-white/80" : "text-ink-soft")}>
          {t("myIncentive", { amount: formatINRFull(row.incentivePaise) })}
        </p>
      ) : null}
    </>
  );
  if (onDark) {
    return (
      <div
        className="rounded-2xl border border-white/10 bg-white/5 p-4 sm:p-5"
        data-testid="my-month"
      >
        {body}
      </div>
    );
  }
  return (
    <Card data-testid="my-month">
      <CardBody>{body}</CardBody>
    </Card>
  );
}

// ---- Incentives ------------------------------------------------------------------------------------

const STATUS_TONE: Record<IncentiveStatus, ChipTone> = {
  pending: "amber",
  approved: "sky",
  paid: "emerald",
  cancelled: "neutral",
};

export function IncentiveStatusChip({ status }: { status: IncentiveStatus }) {
  const t = useTranslations("team.incentives.status");
  return <StatusChip tone={STATUS_TONE[status]}>{t(status)}</StatusChip>;
}

function PlanCard({ data, month }: { data: IncentivesData; month: string }) {
  const t = useTranslations("team.incentives");
  const { run, pending, error, fieldErr } = useRun();
  const work = useRun();
  const [f, setF] = useState({
    enabled: data.plan.enabled,
    share: String(data.plan.shareBps / 100),
    bonus: BigInt(data.plan.bonusPaise) > 0n ? typedAmount(BigInt(data.plan.bonusPaise)) : "",
  });
  const [saved, setSaved] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  if (!data.can.manage)
    return (
      <p className="glass-inset text-ink-soft mb-5 rounded-xl p-4 text-[14px]">
        {data.plan.enabled
          ? t("planSummary", {
              share: data.plan.shareBps / 100,
              bonus: formatINR(BigInt(data.plan.bonusPaise)),
              hasBonus: BigInt(data.plan.bonusPaise) > 0n ? "yes" : "no",
            })
          : t("planOff")}
      </p>
    );
  return (
    <Card className="mb-6" data-testid="incentive-plan">
      <CardBody className="space-y-4">
        <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
          <IndianRupee className="text-brand-600 size-5" aria-hidden /> {t("planTitle")}
        </h2>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setSaved(false);
            run(
              () => saveIncentivePlanAction(f),
              () => setSaved(true),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <label className="flex items-center gap-3 text-[14px]">
            <Switch
              checked={f.enabled}
              onCheckedChange={(v) => setF({ ...f, enabled: v })}
              aria-label={t("enabled")}
            />
            <span className="text-ink">{t("enabled")}</span>
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("share")} htmlFor="ip-share" error={fieldErr("share")}>
              <Input
                id="ip-share"
                inputMode="decimal"
                value={f.share}
                onChange={(e) => setF({ ...f, share: e.target.value })}
              />
            </Field>
            <Field label={t("bonus")} htmlFor="ip-bonus" error={fieldErr("bonus")}>
              <Input
                id="ip-bonus"
                inputMode="decimal"
                placeholder="25,000"
                value={f.bonus}
                onChange={(e) => setF({ ...f, bonus: e.target.value })}
              />
            </Field>
          </div>
          <p className="text-ink-muted text-[13px]">{t("planHint")}</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" loading={pending}>
              {t("savePlan")}
            </Button>
            {saved ? (
              <span className="text-ink-soft text-[13px]" role="status">
                {t("saved")}
              </span>
            ) : null}
          </div>
        </form>
        <div className="border-line flex flex-wrap items-center gap-3 border-t pt-4">
          <Button
            variant="secondary"
            loading={work.pending}
            onClick={() =>
              work.run(() =>
                workOutIncentivesAction({ month }).then((r) => {
                  if (r.ok) setResult(t("workedOut", { ...r.data }));
                  return r;
                }),
              )
            }
          >
            <Handshake aria-hidden /> {t("workOut", { month: formatMonth(month) })}
          </Button>
          {result ? (
            <span className="text-ink-soft text-[13px]" role="status">
              {result}
            </span>
          ) : null}
          {work.error ? <Alert tone="error">{work.error}</Alert> : null}
        </div>
      </CardBody>
    </Card>
  );
}

export function IncentivesPanel({
  data,
  month,
  today,
}: {
  data: IncentivesData;
  month: string;
  today: string;
}) {
  const t = useTranslations("team.incentives");
  const approve = useRun();
  const [paying, setPaying] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const pendingIds = data.rows
    .filter((r) => r.status === "pending" && r.userId !== data.me)
    .map((r) => r.id);
  const total = data.rows
    .filter((r) => r.status !== "cancelled")
    .reduce((s, r) => s + r.amountPaise, 0n);
  return (
    <>
      <PlanCard data={data} month={month} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
          <CalendarCheck2 className="text-brand-600 size-5" aria-hidden />{" "}
          {t("listTitle", { month: formatMonth(month) })}
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-ink-soft text-[13px]">
            {t("total", { amount: formatINRFull(total) })}
          </span>
          {data.can.manage && pendingIds.length ? (
            <Button
              loading={approve.pending}
              onClick={() => approve.run(() => approveIncentivesAction({ ids: pendingIds }))}
            >
              {t("approveAll", { n: pendingIds.length })}
            </Button>
          ) : null}
        </div>
      </div>
      {approve.error ? (
        <Alert tone="error" className="mb-3">
          {approve.error}
        </Alert>
      ) : null}
      {!data.rows.length ? (
        <p className="glass-inset text-ink-muted rounded-xl p-4 text-[14px]">
          {data.can.manage ? t("emptyManage") : t("empty")}
        </p>
      ) : (
        <ul className="divide-line glass-inset divide-y rounded-xl" data-testid="incentive-list">
          {data.rows.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4"
              data-testid="incentive-row"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-ink font-semibold">{r.name}</span>
                  <IncentiveStatusChip status={r.status} />
                  {r.paidButCancelled ? (
                    <StatusChip tone="rose">{t("paidButCancelled")}</StatusChip>
                  ) : null}
                </div>
                <p className="text-ink-soft mt-0.5 text-[13px]">
                  {r.kind === "bonus" ? (
                    t("bonusLine", { target: formatINR(r.basePaise) })
                  ) : (
                    <>
                      {r.bookingId ? (
                        <Link
                          href={`/bookings/${r.bookingId}`}
                          className="tap-area text-brand-800 hover:underline"
                        >
                          {r.buyerName}
                        </Link>
                      ) : null}
                      {r.unit ? ` · ${r.unit}` : ""}
                      {" · "}
                      {t("shareLine", {
                        share: r.shareBps / 100,
                        base: formatINR(r.basePaise),
                      })}
                    </>
                  )}
                </p>
                {r.status === "paid" && r.paidOn ? (
                  <p className="text-ink-muted text-[12px]">
                    {t("paidOn", { date: formatDate(r.paidOn) })}
                    {r.reference ? ` · ${r.reference}` : ""}
                  </p>
                ) : null}
                {r.status === "cancelled" && r.cancelReason ? (
                  <p className="text-ink-muted text-[12px]">
                    {["booking_cancelled", "booking_changed", "target_not_met"].includes(
                      r.cancelReason,
                    )
                      ? t(`reason.${r.cancelReason}`)
                      : r.cancelReason}
                  </p>
                ) : null}
              </div>
              <span className="text-price text-[17px] font-semibold whitespace-nowrap">
                {formatINRFull(r.amountPaise)}
              </span>
              {data.can.manage && r.status === "approved" ? (
                <Button
                  variant="secondary"
                  onClick={() => setPaying(r.id)}
                  aria-label={t("markPaidFor", { name: r.name })}
                >
                  {t("markPaid")}
                </Button>
              ) : null}
              {data.can.manage && (r.status === "pending" || r.status === "approved") ? (
                <Button
                  variant="ghost"
                  className="text-rose-700"
                  onClick={() => setCancelling(r.id)}
                  aria-label={t("cancelFor", { name: r.name })}
                >
                  {t("cancel")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {paying ? (
        <PayDialog id={paying} today={today} onOpenChange={(o) => !o && setPaying(null)} />
      ) : null}
      {cancelling ? (
        <CancelDialog id={cancelling} onOpenChange={(o) => !o && setCancelling(null)} />
      ) : null}
    </>
  );
}

function PayDialog({
  id,
  today,
  onOpenChange,
}: {
  id: string;
  today: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("team.incentives");
  const { run, pending, error, fieldErr } = useRun();
  const [f, setF] = useState({ paidOn: today, reference: "" });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("payTitle")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => payIncentiveAction({ id, ...f }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("paidOnLabel")} htmlFor="pi-date" error={fieldErr("paidOn")}>
            <Input
              id="pi-date"
              type="date"
              required
              max={today}
              value={f.paidOn}
              onChange={(e) => setF({ ...f, paidOn: e.target.value })}
            />
          </Field>
          <Field label={t("reference")} htmlFor="pi-ref" error={fieldErr("reference")}>
            <Input
              id="pi-ref"
              maxLength={40}
              placeholder={t("referenceHint")}
              value={f.reference}
              onChange={(e) => setF({ ...f, reference: e.target.value })}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {t("markPaid")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ id, onOpenChange }: { id: string; onOpenChange: (o: boolean) => void }) {
  const t = useTranslations("team.incentives");
  const { run, pending, error, fieldErr } = useRun();
  const [reason, setReason] = useState("");
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("cancelTitle")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => cancelIncentiveAction({ id, reason }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("cancelReason")} htmlFor="ci-reason" error={fieldErr("reason")}>
            <Input
              id="ci-reason"
              required
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <Button type="submit" variant="danger" className="w-full" loading={pending}>
            {t("cancel")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
