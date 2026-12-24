"use client";
import { BellRing, FileDown, Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip } from "@/components/crm/status-chip";
import { useRun } from "@/components/crm/use-run";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { formatDate, formatINRFull } from "@/lib/format";
import {
  MAX_OVERDUE_REMINDERS,
  OVERDUE_EVERY,
  REMINDER_DAYS_BEFORE,
  type SkipReason,
} from "@/lib/payment-reminder-options";
import type { ReminderSettings } from "@/lib/payment-reminders";
import {
  pauseRemindersAction,
  saveReminderSettingsAction,
  sendReminderNowAction,
} from "@/server/actions/payment-reminders";
import type {
  BookingRemindersView,
  ReminderSettingsView,
} from "@/server/queries/payment-reminders";

const PAYMENT_FIELDS = ["payment.label", "payment.amount", "payment.due_date"];

// ---- Settings ------------------------------------------------------------------------------------

export function PaymentReminderSettings({ data }: { data: ReminderSettingsView }) {
  const t = useTranslations("buyer.reminders");
  const { run, pending, error } = useRun();
  const [s, setS] = useState<ReminderSettings>(data.settings);
  const [saved, setSaved] = useState(false);
  const tpl = data.templates.find((x) => x.id === s.whatsappTemplateId);
  const set = (p: Partial<ReminderSettings>) => {
    setSaved(false);
    setS((o) => ({ ...o, ...p }));
  };
  return (
    <Card data-testid="reminder-settings">
      <CardBody className="space-y-4">
        <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
          <BellRing className="text-brand-600 size-5" aria-hidden /> {t("settingsTitle")}
        </h2>
        <p className="text-ink-soft text-[14px]">{t("settingsBody")}</p>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => saveReminderSettingsAction(s),
              () => setSaved(true),
            );
          }}
        >
          <label className="text-ink inline-flex min-h-10 items-center gap-3 text-[14px] font-medium">
            <Switch
              checked={s.enabled}
              onCheckedChange={(v) => set({ enabled: v })}
              aria-label={t("enabled")}
            />
            {t("enabled")}
          </label>
          <fieldset className="space-y-2">
            <legend className="text-ink mb-1 text-[14px] font-medium">{t("daysBefore")}</legend>
            <div className="flex flex-wrap gap-2">
              {REMINDER_DAYS_BEFORE.map((d) => {
                const on = s.daysBefore.includes(d);
                return (
                  <label
                    key={d}
                    className="glass-inset text-ink-soft inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl px-3 text-[13px]"
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      className="accent-brand-900 size-4"
                      onChange={() =>
                        set({
                          daysBefore: on
                            ? s.daysBefore.filter((x) => x !== d)
                            : [...s.daysBefore, d].sort((a, b) => b - a),
                        })
                      }
                    />
                    {t("dayOption", { n: d })}
                  </label>
                );
              })}
            </div>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("overdueEvery")} htmlFor="rm-every">
              <Select
                id="rm-every"
                value={String(s.overdueEvery)}
                onChange={(e) => set({ overdueEvery: Number(e.target.value) })}
              >
                {OVERDUE_EVERY.map((n) => (
                  <option key={n} value={n}>
                    {t("overdueOption", { n })}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("overdueMax")} htmlFor="rm-max">
              <Select
                id="rm-max"
                value={String(s.overdueMax)}
                disabled={!s.overdueEvery}
                onChange={(e) => set({ overdueMax: Number(e.target.value) })}
              >
                {Array.from({ length: MAX_OVERDUE_REMINDERS }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {t("maxOption", { n })}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <label className="text-ink-soft inline-flex min-h-10 items-center gap-3 text-[14px]">
            <Switch
              checked={s.email}
              onCheckedChange={(v) => set({ email: v })}
              aria-label={t("email")}
            />
            {t("email")}
          </label>
          <Field label={t("whatsapp")} htmlFor="rm-wa" hint={t("whatsappHint")}>
            <Select
              id="rm-wa"
              value={s.whatsappTemplateId ?? ""}
              onChange={(e) => set({ whatsappTemplateId: e.target.value || null })}
            >
              <option value="">{t("whatsappNone")}</option>
              {data.templates.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </Select>
          </Field>
          {tpl && !tpl.variables.some((v) => PAYMENT_FIELDS.includes(v.field)) ? (
            <Alert tone="info">{t("noFields")}</Alert>
          ) : null}
          <Button type="submit" disabled={pending}>
            {t("save")}
          </Button>
        </form>
        {error ? <Alert tone="error">{error}</Alert> : null}
        {saved ? <Alert tone="success">{t("saved")}</Alert> : null}
      </CardBody>
    </Card>
  );
}

// ---- The card on a booking ---------------------------------------------------------------------

export function BookingRemindersPanel({
  d,
  className,
}: {
  d: BookingRemindersView;
  className?: string;
}) {
  const t = useTranslations("buyer.reminders");
  const { run, pending, error } = useRun();
  const [pick, setPick] = useState(d.open[0]?.id ?? "");
  const [note, setNote] = useState<{ tone: "success" | "info"; text: string } | null>(null);
  const channels = [
    d.channels.whatsapp ? t("channelWhatsapp") : null,
    d.channels.email ? t("channelEmail") : null,
  ].filter((x): x is string => !!x);
  const channelText =
    channels.length === 2 ? t("and", { a: channels[0]!, b: channels[1]! }) : (channels[0] ?? "");
  const state = !d.firmOn ? "firmOff" : d.paused ? "paused" : "on";
  const skip = (r: SkipReason) => t(`skip.${r}`);
  return (
    <Card className={className} data-testid="booking-reminders">
      <CardBody className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
            <BellRing className="text-brand-600 size-5" aria-hidden /> {t("cardTitle")}
          </h2>
          <StatusChip tone={state === "on" ? "emerald" : state === "paused" ? "amber" : "neutral"}>
            {t(state)}
          </StatusChip>
        </div>
        {!d.active ? (
          <p className="text-ink-muted text-[13px]">{t("notActive")}</p>
        ) : (
          <>
            {!d.firmOn ? (
              <p className="text-ink-muted text-[13px]">{t("firmOffBody")}</p>
            ) : d.paused ? (
              <p className="text-ink-muted text-[13px]">{t("pausedBody")}</p>
            ) : channelText ? (
              <p className="text-ink-soft text-[13px]">
                {t("channels", { channels: channelText })}
              </p>
            ) : null}
            {d.canManage && d.firmOn ? (
              <label className="text-ink-soft inline-flex min-h-10 items-center gap-2 text-[13px]">
                <Switch
                  checked={d.paused}
                  disabled={pending}
                  onCheckedChange={(v) =>
                    run(() => pauseRemindersAction({ bookingId: d.bookingId, paused: v }))
                  }
                  aria-label={t("pause")}
                />
                {t("pause")}
              </label>
            ) : null}
            {d.canManage && channels.length ? (
              d.open.length ? (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setNote(null);
                    run(async () => {
                      const r = await sendReminderNowAction({ paymentId: pick });
                      if (r.ok)
                        setNote(
                          r.data.skipReason
                            ? {
                                tone: "info",
                                text: t("skippedNow", { reason: skip(r.data.skipReason) }),
                              }
                            : { tone: "success", text: t("sentNow") },
                        );
                      return r;
                    });
                  }}
                >
                  <Field label={t("pickInstalment")} htmlFor={`rm-pick-${d.bookingId}`}>
                    <Select
                      id={`rm-pick-${d.bookingId}`}
                      value={pick}
                      onChange={(e) => setPick(e.target.value)}
                    >
                      {d.open.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label} · {formatINRFull(BigInt(p.leftPaise))}
                          {p.dueOn ? ` · ${formatDate(p.dueOn)}` : ""}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Button type="submit" variant="secondary" size="sm" loading={pending}>
                    <Send aria-hidden /> {t("sendNow")}
                  </Button>
                </form>
              ) : (
                <p className="text-ink-muted text-[13px]">{t("nothingOpen")}</p>
              )
            ) : null}
          </>
        )}
        <div aria-live="polite">
          {note ? <Alert tone={note.tone}>{note.text}</Alert> : null}
          {error ? <Alert tone="error">{error}</Alert> : null}
        </div>
        <div>
          <h3 className="text-ink mb-1 text-[13px] font-medium">{t("history")}</h3>
          {d.history.length === 0 ? (
            <p className="text-ink-muted text-[13px]">{t("noHistory")}</p>
          ) : (
            <ul className="divide-line divide-y" data-testid="reminder-history">
              {d.history.map((h) => (
                <li key={h.id} className="py-2 text-[12px]">
                  <p className="text-ink font-medium">
                    {formatDate(h.sentOn)} · {h.paymentLabel}
                  </p>
                  <p className="text-ink-muted">
                    {t(`kind.${h.kind}`)}
                    {h.byName ? ` ${t("by", { name: h.byName })}` : ""}
                    {" · "}
                    {h.skipReason
                      ? t("skippedNow", { reason: skip(h.skipReason) })
                      : t(
                          `via.${h.whatsapp && h.emailed ? "both" : h.whatsapp ? "whatsapp" : "email"}`,
                        )}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
        <a
          href={`/api/bookings/${d.bookingId}/statement`}
          target="_blank"
          rel="noopener"
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          <FileDown aria-hidden /> {t("statement")}
        </a>
      </CardBody>
    </Card>
  );
}
