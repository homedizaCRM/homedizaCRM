"use client";
import {
  CheckCircle2,
  FilePen,
  FileSignature,
  FileText,
  MessageSquareWarning,
  RotateCcw,
  Send,
  ShieldCheck,
  Undo2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/crm/use-run";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { cn } from "@/lib/cn";
import { formatDate, formatDateTime } from "@/lib/format";
import {
  PAPER_FIELDS,
  PAPER_KINDS,
  TEMPLATE_MAX,
  type PaperKind,
  type PaperStatus,
} from "@/lib/booking-paper-options";
import {
  acceptPaperAction,
  createPaperAction,
  declinePaperAction,
  resetPaperTemplateAction,
  savePaperTemplateAction,
  sendPaperAction,
  sendPaperCodeAction,
  withdrawPaperAction,
} from "@/server/actions/booking-papers";
import type { BuyerPaper, PaperRow } from "@/server/domain/booking-papers";
import type { BookingPapersData, PaperTemplatesData } from "@/server/queries/booking-papers";

const TONE: Record<PaperStatus, ChipTone> = {
  draft: "sky",
  sent: "amber",
  accepted: "emerald",
  declined: "rose",
  withdrawn: "neutral",
};

export function PaperStatusChip({
  status,
  forBuyer = false,
}: {
  status: PaperStatus;
  /** On the buyer's own page "Waiting for buyer" reads "Waiting for you". */
  forBuyer?: boolean;
}) {
  const t = useTranslations("papers.status");
  return (
    <StatusChip tone={TONE[status]}>
      {forBuyer && status === "sent" ? t("sentForBuyer") : t(status)}
    </StatusChip>
  );
}

const LIVE: PaperStatus[] = ["draft", "sent", "accepted"];

// ---- Staff: the card on a booking ------------------------------------------------------------------

function StaffRow({ r, canManage }: { r: PaperRow; canManage: boolean }) {
  const t = useTranslations("papers");
  const { run, pending, error } = useRun();
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const when =
    r.status === "accepted" && r.acceptedAt
      ? t("card.acceptedOn", {
          at: formatDateTime(r.acceptedAt),
          via: t(`pdf.via.${r.acceptedVia ?? "sms"}`),
        })
      : r.status === "declined" && r.declinedAt
        ? t("card.declinedOn", { date: formatDate(r.declinedAt) })
        : r.status === "withdrawn" && r.withdrawnAt
          ? t("card.withdrawnOn", { date: formatDate(r.withdrawnAt) })
          : r.status === "sent" && r.sentAt
            ? t("card.sentOn", { date: formatDate(r.sentAt) })
            : t("card.madeOn", { date: formatDate(r.createdAt) });
  return (
    <li className="space-y-2 py-3" data-testid={`paper-${r.kind}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-ink text-[15px] font-medium">{t(`kinds.${r.kind}`)}</p>
          <p className="text-ink-muted text-[12px] tabular-nums">
            {r.number} · {when}
          </p>
        </div>
        <PaperStatusChip status={r.status} />
      </div>
      {r.status === "declined" && r.declineReason ? (
        <p className="glass-inset text-ink-soft rounded-xl px-3 py-2 text-[13px]">
          <span className="text-ink font-medium">{t("card.buyerSaid")}</span> {r.declineReason}
        </p>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {note ? <Alert tone="success">{note}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <a
          href={`/api/papers/${r.id}/pdf`}
          target="_blank"
          rel="noopener"
          className={buttonVariants({ variant: "secondary" })}
        >
          <FileText aria-hidden /> {t("card.pdf")}
        </a>
        {canManage && r.status === "draft" ? (
          <Button
            loading={pending}
            onClick={() =>
              run(async () => {
                const res = await sendPaperAction({ paperId: r.id });
                if (res.ok)
                  setNote(res.data.emailed ? t("card.sentEmailed") : t("card.sentNoEmail"));
                return res;
              })
            }
          >
            <Send aria-hidden /> {t("card.send")}
          </Button>
        ) : null}
        {canManage && LIVE.includes(r.status) ? (
          <Button variant="ghost" onClick={() => setConfirm(true)}>
            <Undo2 aria-hidden /> {t("card.withdraw")}
          </Button>
        ) : null}
      </div>
      {confirm ? (
        <Dialog open onOpenChange={(v) => !v && setConfirm(false)}>
          <DialogContent
            title={t("card.withdrawTitle", { number: r.number })}
            description={
              r.status === "accepted" ? t("card.withdrawAccepted") : t("card.withdrawBody")
            }
          >
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirm(false)}>
                {t("card.cancel")}
              </Button>
              <Button
                variant="danger"
                loading={pending}
                onClick={() =>
                  run(
                    () => withdrawPaperAction({ paperId: r.id }),
                    () => setConfirm(false),
                  )
                }
              >
                {t("card.withdraw")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </li>
  );
}

/** Booking page: the booking form and allotment letter, made, sent and answered. */
export function BookingPapersPanel({ d, className }: { d: BookingPapersData; className?: string }) {
  const t = useTranslations("papers");
  const { run, pending, error } = useRun();
  const [making, setMaking] = useState<PaperKind | null>(null);
  const live = new Set(d.rows.filter((r) => LIVE.includes(r.status)).map((r) => r.kind));
  const canMake = PAPER_KINDS.filter((k) => !live.has(k));
  return (
    <Card className={className} data-testid="booking-papers">
      <CardBody className="space-y-3">
        <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
          <FileSignature className="text-brand-600 size-5" aria-hidden /> {t("card.title")}
        </h2>
        <p className="text-ink-soft text-[13px]">{t("card.body")}</p>
        {d.can.manage && !d.hasBuyerLink ? <Alert tone="info">{t("card.needLink")}</Alert> : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
        {d.rows.length ? (
          <ul className="divide-line divide-y">
            {d.rows.map((r) => (
              <StaffRow key={r.id} r={r} canManage={d.can.manage} />
            ))}
          </ul>
        ) : (
          <p className="text-ink-muted text-[13px]">{t("card.none")}</p>
        )}
        {d.can.manage && canMake.length ? (
          <div className="flex flex-wrap gap-2 pt-1">
            {canMake.map((k) => (
              <Button
                key={k}
                variant="secondary"
                loading={pending && making === k}
                disabled={pending}
                onClick={() => {
                  setMaking(k);
                  run(() => createPaperAction({ bookingId: d.bookingId, kind: k }));
                }}
              >
                <FilePen aria-hidden /> {t(`card.make.${k}`)}
              </Button>
            ))}
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}

// ---- The buyer -------------------------------------------------------------------------------------

function BuyerPaperRow({ token, p }: { token: string; p: BuyerPaper }) {
  const t = useTranslations("papers.buyer");
  const tk = useTranslations("papers.kinds");
  const tl = useTranslations("papers.kindsLower");
  const { run, pending, error, fieldErr } = useRun();
  const [mode, setMode] = useState<"idle" | "accept" | "decline">("idle");
  const [hint, setHint] = useState<{ channel: "sms" | "email"; hint: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [agree, setAgree] = useState(false);
  const [reason, setReason] = useState("");
  const name = tk(p.kind);
  const lower = tl(p.kind);
  const id = `paper-${p.id}`;
  return (
    <li className="space-y-3 py-3" data-testid={`buyer-paper-${p.kind}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-ink text-[15px] font-medium">{name}</p>
          <p className="text-ink-muted text-[12px] tabular-nums">
            {p.number}
            {p.status === "accepted" && p.acceptedAt
              ? ` · ${t("acceptedOn", { date: formatDate(p.acceptedAt) })}`
              : p.status === "declined" && p.declinedAt
                ? ` · ${t("declinedOn", { date: formatDate(p.declinedAt) })}`
                : p.sentAt
                  ? ` · ${t("sentOn", { date: formatDate(p.sentAt) })}`
                  : ""}
          </p>
        </div>
        <PaperStatusChip status={p.status} forBuyer />
      </div>
      <div className="flex flex-wrap gap-2">
        <a
          href={`/b/${token}/paper/${p.id}`}
          target="_blank"
          rel="noopener"
          className={buttonVariants({ variant: "secondary" })}
        >
          <FileText aria-hidden /> {t("read", { paper: lower })}
        </a>
        {p.status === "sent" && mode === "idle" ? (
          <>
            <Button onClick={() => setMode("accept")}>
              <CheckCircle2 aria-hidden /> {t("accept")}
            </Button>
            <Button variant="ghost" onClick={() => setMode("decline")}>
              <MessageSquareWarning aria-hidden /> {t("decline")}
            </Button>
          </>
        ) : null}
      </div>
      {p.status === "declined" ? (
        <p className="text-ink-soft text-[13px]">{t("declinedNote")}</p>
      ) : null}
      {error || problem ? <Alert tone="error">{problem ?? error}</Alert> : null}

      {p.status === "sent" && mode === "accept" ? (
        <div className="glass-inset space-y-3 rounded-2xl p-4">
          <p className="text-ink-soft flex items-start gap-2 text-[13px]">
            <ShieldCheck className="text-brand-600 mt-0.5 size-4 shrink-0" aria-hidden />
            {t("acceptHow")}
          </p>
          {!hint ? (
            <Button
              loading={pending}
              onClick={() => {
                setProblem(null);
                run(async () => {
                  const r = await sendPaperCodeAction({ token, paperId: p.id });
                  if (r.ok) {
                    if (r.data.sent) setHint({ channel: r.data.channel, hint: r.data.hint });
                    else setProblem(t(`codeProblem.${r.data.reason}`));
                  }
                  return r;
                });
              }}
            >
              <Send aria-hidden /> {t("sendCode")}
            </Button>
          ) : (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                setProblem(null);
                run(async () => {
                  const r = await acceptPaperAction({
                    token,
                    paperId: p.id,
                    code,
                    agree: agree as true,
                  });
                  if (r.ok && !r.data.ok) setProblem(t(`answerProblem.${r.data.reason}`));
                  if (r.ok && r.data.ok) setMode("idle");
                  return r;
                });
              }}
            >
              <p className="text-ink text-[13px]" role="status">
                {t(hint.channel === "sms" ? "codeSentSms" : "codeSentEmail", { to: hint.hint })}
              </p>
              <Field label={t("code")} htmlFor={`${id}-code`} error={fieldErr("code")}>
                <Input
                  id={`${id}-code`}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  className="max-w-40 tracking-[0.3em] tabular-nums"
                />
              </Field>
              <label className="flex min-h-10 cursor-pointer items-start gap-3 text-[14px]">
                <input
                  type="checkbox"
                  className="accent-brand-900 mt-0.5 size-5"
                  checked={agree}
                  onChange={(e) => setAgree(e.target.checked)}
                />
                <span>{t("agree", { paper: `${lower} ${p.number}` })}</span>
              </label>
              {fieldErr("agree") ? (
                <p className="text-[12px] text-rose-700" role="alert">
                  {fieldErr("agree")}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" loading={pending}>
                  <CheckCircle2 aria-hidden /> {t("acceptNow")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => {
                    setHint(null);
                    setCode("");
                  }}
                >
                  <RotateCcw aria-hidden /> {t("newCode")}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setMode("idle")}>
                  {t("notNow")}
                </Button>
              </div>
            </form>
          )}
        </div>
      ) : null}

      {p.status === "sent" && mode === "decline" ? (
        <form
          className="glass-inset space-y-3 rounded-2xl p-4"
          onSubmit={(e) => {
            e.preventDefault();
            setProblem(null);
            run(async () => {
              const r = await declinePaperAction({ token, paperId: p.id, reason });
              if (r.ok && !r.data.ok) setProblem(t(`answerProblem.${r.data.reason}`));
              if (r.ok && r.data.ok) setMode("idle");
              return r;
            });
          }}
        >
          <Field
            label={t("whatToChange")}
            htmlFor={`${id}-reason`}
            error={fieldErr("reason")}
            hint={t("whatToChangeHint")}
          >
            <Textarea
              id={`${id}-reason`}
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={pending}>
              <Send aria-hidden /> {t("sendChanges")}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setMode("idle")}>
              {t("notNow")}
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

/** The buyer's page: papers from the firm to read and accept. */
export function BuyerPapers({ token, papers }: { token: string; papers: BuyerPaper[] }) {
  const t = useTranslations("papers.buyer");
  if (!papers.length) return null;
  const waiting = papers.filter((p) => p.status === "sent").length;
  return (
    <Card data-testid="buyer-papers" className={cn(waiting && "ring-brand-200 ring-2")}>
      <CardBody className="space-y-2">
        <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
          <FileSignature className="text-brand-600 size-5" aria-hidden /> {t("title")}
        </h2>
        <p className="text-ink-soft text-[14px]">
          {waiting ? t("waiting", { n: waiting }) : t("allDone")}
        </p>
        <ul className="divide-line divide-y">
          {papers.map((p) => (
            <BuyerPaperRow key={p.id} token={token} p={p} />
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

// ---- Settings --------------------------------------------------------------------------------------

function TemplateEditor({ row }: { row: PaperTemplatesData[number] }) {
  const t = useTranslations("papers.settings");
  const tk = useTranslations("papers.kinds");
  const { run, pending, error, fieldErr } = useRun();
  const [body, setBody] = useState(row.body);
  const [saved, setSaved] = useState<string | null>(null);
  const id = `tpl-${row.kind}`;
  return (
    <form
      className="glass-inset space-y-3 rounded-2xl p-4"
      data-testid={id}
      onSubmit={(e) => {
        e.preventDefault();
        setSaved(null);
        run(
          () => savePaperTemplateAction({ kind: row.kind, body }),
          () => setSaved(t("saved")),
        );
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-ink text-[15px] font-semibold">{tk(row.kind)}</h3>
        <span className="text-ink-muted text-[12px]">
          {row.custom
            ? t("version", { n: row.version, date: row.updatedAt ? formatDate(row.updatedAt) : "" })
            : t("builtIn")}
        </span>
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {saved ? <Alert tone="success">{saved}</Alert> : null}
      <Field label={t("wording")} htmlFor={id} error={fieldErr("body")} hint={t("wordingHint")}>
        <Textarea
          id={id}
          rows={12}
          maxLength={TEMPLATE_MAX}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          className="font-mono text-[13px] leading-relaxed"
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={pending} disabled={body === row.body}>
          {t("save")}
        </Button>
        {row.custom ? (
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() =>
              confirm(t("resetConfirm")) &&
              run(
                () => resetPaperTemplateAction({ kind: row.kind }),
                () => {
                  setBody(row.defaultBody);
                  setSaved(t("resetDone"));
                },
              )
            }
          >
            <RotateCcw aria-hidden /> {t("reset")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** Settings → Buyer page: the firm's wording for booking forms and allotment letters. */
export function PaperTemplateSettings({ rows }: { rows: PaperTemplatesData }) {
  const t = useTranslations("papers.settings");
  return (
    <Card data-testid="paper-templates">
      <CardBody className="space-y-4">
        <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
          <FileSignature className="text-brand-600 size-5" aria-hidden /> {t("title")}
        </h2>
        <p className="text-ink-soft text-[14px]">{t("body")}</p>
        <div>
          <p className="text-ink mb-2 text-[13px] font-medium">{t("fields")}</p>
          <ul className="flex flex-wrap gap-1.5" aria-label={t("fields")}>
            {PAPER_FIELDS.map((f) => (
              <li key={f}>
                <code className="glass-inset text-brand-900 inline-block rounded-full px-2.5 py-1 text-[12px]">
                  {`{{${f}}}`}
                </code>
              </li>
            ))}
          </ul>
          <p className="text-ink-muted mt-2 text-[12px]">{t("privacy")}</p>
        </div>
        {rows.map((r) => (
          <TemplateEditor key={`${r.kind}-${r.version}`} row={r} />
        ))}
      </CardBody>
    </Card>
  );
}
