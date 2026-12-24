"use client";
import { Check, KeyRound, Send, Wrench } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { DaysLeft, PossessionStatusChip, SNAG_TONE } from "@/components/bookings/possession";
import { StatusChip } from "@/components/crm/status-chip";
import { useRun } from "@/components/crm/use-run";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { buyerAcceptSnagAction, buyerSnagAction } from "@/server/actions/possession";
import type { BuyerPossession } from "@/server/domain/possession";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { CHECKLIST_ITEMS, SNAG_ROOMS, type SnagRoom } from "@/lib/possession-options";

/** M42: the buyer's possession card: date, handover steps, and things to fix. */
export function BuyerPossessionCard({ token, p }: { token: string; p: BuyerPossession }) {
  const t = useTranslations("possession.buyer");
  const tc = useTranslations("possession.checklist");
  const tr = useTranslations("possession.rooms");
  const ts = useTranslations("possession.snagStatus");
  const { run, pending, error, fieldErr } = useRun();
  const [room, setRoom] = useState<SnagRoom>("kitchen");
  const [text, setText] = useState("");
  const [note, setNote] = useState<"sent" | "error" | null>(null);
  const done = (r: { ok: boolean; data?: unknown }) =>
    r.ok && (r.data as { ok?: boolean } | undefined)?.ok === true;

  return (
    <Card data-testid="buyer-possession">
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
              <KeyRound className="text-brand-600 size-5" aria-hidden /> {t("title")}
            </h2>
            <p className="text-ink-soft mt-0.5 text-[14px]">{t("subtitle")}</p>
          </div>
          <PossessionStatusChip status={p.status} />
        </div>

        {p.handedOverOn ? (
          <Alert tone="success">{t("handedOver", { date: formatDate(p.handedOverOn) })}</Alert>
        ) : (
          <div className="glass-inset rounded-2xl p-4">
            <p className="text-ink-muted text-[12px]">{t("date")}</p>
            {p.possessionOn ? (
              <p className="flex flex-wrap items-baseline gap-x-3">
                <span className="text-price text-[22px] font-semibold tabular-nums">
                  {formatDate(p.possessionOn)}
                </span>
                <DaysLeft days={p.daysLeft} />
              </p>
            ) : (
              <p className="text-ink-soft text-[14px]">{t("notSet")}</p>
            )}
          </div>
        )}

        <div>
          <h3 className="text-ink mb-2 text-[15px] font-semibold">
            {t("checklist")}{" "}
            <span className="text-ink-muted text-[12px] font-normal tabular-nums">
              {p.progress.done}/{p.progress.total}
            </span>
          </h3>
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {CHECKLIST_ITEMS.map((item) => {
              const on = p.checklist[item];
              return (
                <li key={item} className="flex items-center gap-2 text-[14px]">
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-md border",
                      on ? "bg-brand-600 border-brand-600 text-white" : "border-line bg-white",
                    )}
                  >
                    {on ? <Check className="size-3.5" /> : null}
                  </span>
                  <span className={on ? "text-ink" : "text-ink-muted"}>{tc(item)}</span>
                  {on ? <span className="sr-only">{t("done")}</span> : null}
                </li>
              );
            })}
          </ul>
        </div>

        <div>
          <h3 className="text-ink mb-2 flex items-center gap-2 text-[15px] font-semibold">
            <Wrench className="text-brand-600 size-4" aria-hidden /> {t("snags")}
          </h3>
          {error || note === "error" ? (
            <Alert tone="error" className="mb-2">
              {error ?? t("error")}
            </Alert>
          ) : null}
          {note === "sent" ? (
            <Alert tone="success" className="mb-2">
              {t("sent")}
            </Alert>
          ) : null}
          {p.snags.length ? (
            <ul className="divide-line divide-y" data-testid="buyer-snags">
              {p.snags.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-ink text-[14px]">{s.description}</p>
                    <p className="text-ink-muted text-[12px]">{tr(s.room)}</p>
                  </div>
                  <StatusChip tone={SNAG_TONE[s.status]}>
                    {s.status === "accepted" ? t("accepted") : ts(s.status)}
                  </StatusChip>
                  {s.status === "fixed" ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={pending}
                      onClick={() =>
                        run(async () => {
                          const r = await buyerAcceptSnagAction({ token, snagId: s.id });
                          setNote(done(r) ? null : "error");
                          return r;
                        })
                      }
                    >
                      <Check aria-hidden /> {t("accept")}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-muted text-[14px]">{t("noSnags")}</p>
          )}

          <form
            className="glass-inset mt-3 space-y-3 rounded-2xl p-4"
            onSubmit={(e) => {
              e.preventDefault();
              setNote(null);
              run(async () => {
                const r = await buyerSnagAction({ token, room, description: text });
                if (done(r)) {
                  setText("");
                  setNote("sent");
                } else if (r.ok) setNote("error");
                return r;
              });
            }}
          >
            <p className="text-ink text-[14px] font-medium">{t("report")}</p>
            <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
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
              <Field
                label={t("report")}
                htmlFor="buyer-snag"
                hint={t("reportHint")}
                error={fieldErr("description")}
                className="[&>label]:sr-only"
              >
                <Input
                  id="buyer-snag"
                  required
                  minLength={3}
                  maxLength={500}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              </Field>
            </div>
            <Button type="submit" loading={pending}>
              <Send aria-hidden /> {t("send")}
            </Button>
          </form>
        </div>
      </CardBody>
    </Card>
  );
}
