"use client";
import { KeyRound, LogOut, Mail, Smartphone, Trash2, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { StatusChip } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { CopyField } from "@/components/settings/sources";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import { BUYER_CHECKS, type BuyerCheck } from "@/lib/buyer-portal";
import {
  createBuyerLinkAction,
  revokeBuyerLinkAction,
  saveBuyerSettingsAction,
  sendBuyerCodeAction,
  signOutBuyerAction,
  verifyBuyerCodeAction,
  verifyBuyerDigitsAction,
} from "@/server/actions/buyer-portal";
import type { BuyerLinkView } from "@/server/queries/buyer-portal";

// ---- Staff: the card on a booking ------------------------------------------------------------------

export function BuyerLinkPanel({ d, className }: { d: BuyerLinkView; className?: string }) {
  const t = useTranslations("buyer.card");
  const ts = useTranslations("buyer.settings");
  const { run, pending, error } = useRun();
  const [confirm, setConfirm] = useState(false);
  const l = d.link;
  return (
    <Card className={className} data-testid="buyer-link-panel">
      <CardBody className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
            <UserRound className="text-brand-600 size-5" aria-hidden /> {t("title")}
          </h2>
          {l?.locked ? <StatusChip tone="amber">{t("locked")}</StatusChip> : null}
        </div>
        <p className="text-ink-soft text-[13px]">{t("body")}</p>
        {error ? <Alert tone="error">{error}</Alert> : null}
        {!d.available ? (
          <p className="text-ink-muted text-[13px]">{t("cancelled")}</p>
        ) : !d.canManage ? (
          <p className="text-ink-muted text-[13px]">{t("askManager")}</p>
        ) : l ? (
          <>
            <CopyField id={`buyer-${d.bookingId}`} label={t("link")} value={l.url} />
            <p className="text-ink-muted text-[12px]">
              {t("check", { check: ts(`checks.${d.check}`) })}
              {" · "}
              {l.lastOpenedAt
                ? t("opened", { n: l.signInCount, at: formatDateTime(l.lastOpenedAt) })
                : t("notOpened")}
            </p>
            <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
              <Trash2 aria-hidden /> {t("switchOff")}
            </Button>
          </>
        ) : (
          <Button
            loading={pending}
            onClick={() => run(() => createBuyerLinkAction({ bookingId: d.bookingId }))}
          >
            <KeyRound aria-hidden /> {t("make")}
          </Button>
        )}
      </CardBody>
      {confirm ? (
        <Dialog open onOpenChange={(v) => !v && setConfirm(false)}>
          <DialogContent title={t("switchOffTitle")} description={t("switchOffBody")}>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirm(false)}>
                {t("cancel")}
              </Button>
              <Button
                variant="danger"
                disabled={pending}
                onClick={() =>
                  run(
                    () => revokeBuyerLinkAction({ bookingId: d.bookingId }),
                    () => setConfirm(false),
                  )
                }
              >
                {t("switchOff")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </Card>
  );
}

// ---- Settings ------------------------------------------------------------------------------------

export function BuyerSettings({ check }: { check: BuyerCheck }) {
  const t = useTranslations("buyer.settings");
  const { run, pending, error } = useRun();
  const [value, setValue] = useState<BuyerCheck>(check);
  const [saved, setSaved] = useState(false);
  return (
    <Card>
      <CardBody className="space-y-4">
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
        <p className="text-ink-soft text-[14px]">{t("body")}</p>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setSaved(false);
            run(
              () => saveBuyerSettingsAction({ check: value }),
              () => setSaved(true),
            );
          }}
        >
          <fieldset className="space-y-2">
            <legend className="text-ink mb-2 text-[14px] font-medium">{t("check")}</legend>
            {BUYER_CHECKS.map((c) => {
              const Icon = c === "phone_digits" ? Smartphone : Mail;
              return (
                <label
                  key={c}
                  className={cn(
                    "glass-inset flex cursor-pointer items-start gap-3 rounded-xl p-3 transition-colors duration-200",
                    value === c && "ring-brand-600 ring-2",
                  )}
                >
                  <input
                    type="radio"
                    name="buyer-check"
                    value={c}
                    checked={value === c}
                    onChange={() => setValue(c)}
                    className="accent-brand-900 mt-1 size-4"
                  />
                  <Icon className="text-brand-700 mt-0.5 size-5 shrink-0" aria-hidden />
                  <span>
                    <span className="text-ink block text-[14px] font-medium">
                      {t(`checks.${c}`)}
                    </span>
                    <span className="text-ink-muted block text-[12px]">{t(`checkHelp.${c}`)}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          <p className="text-ink-muted text-[12px]">{t("lock")}</p>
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

// ---- The buyer: the check and sign-out ----------------------------------------------------------

type Reason = "gone" | "wrong" | "locked" | "method" | "no_phone" | "expired";

export function BuyerCheckForm({
  token,
  firmName,
  method,
  locked,
  emailHint,
  hasPhone,
}: {
  token: string;
  firmName: string;
  method: BuyerCheck;
  locked: boolean;
  emailHint: string | null;
  hasPhone: boolean;
}) {
  const t = useTranslations("buyer.page");
  const te = useTranslations("errors");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [value, setValue] = useState("");
  const [msg, setMsg] = useState<{ tone: "error" | "success" | "info"; text: string } | null>(
    locked ? { tone: "error", text: t("locked", { firm: firmName }) } : null,
  );
  const [sent, setSent] = useState(false);
  const reasonText = (r: Reason | "no_email" | "too_many") =>
    r === "wrong"
      ? t("wrong")
      : r === "locked"
        ? t("locked", { firm: firmName })
        : r === "expired"
          ? t("expired")
          : r === "too_many"
            ? t("tooMany")
            : r === "method"
              ? t("method")
              : r === "no_email"
                ? t("noEmail", { firm: firmName })
                : r === "no_phone"
                  ? t("noPhone", { firm: firmName })
                  : t("goneBody");

  if (method === "phone_digits" && !hasPhone)
    return <Alert tone="info">{t("noPhone", { firm: firmName })}</Alert>;
  if (method === "email_code" && !emailHint)
    return <Alert tone="info">{t("noEmail", { firm: firmName })}</Alert>;

  const verify = () =>
    start(async () => {
      const r =
        method === "phone_digits"
          ? await verifyBuyerDigitsAction({ token, digits: value })
          : await verifyBuyerCodeAction({ token, code: value });
      if (!r.ok) {
        setMsg({
          tone: "error",
          text:
            r.error.code === "validation" && r.error.message ? r.error.message : te(r.error.code),
        });
        return;
      }
      if (!r.data.ok) {
        setValue("");
        setMsg({ tone: "error", text: reasonText(r.data.reason) });
        return;
      }
      router.refresh();
    });
  const send = () =>
    start(async () => {
      const r = await sendBuyerCodeAction({ token });
      if (!r.ok) {
        setMsg({ tone: "error", text: te(r.error.code) });
        return;
      }
      if (!r.data.sent) {
        setMsg({ tone: "error", text: reasonText(r.data.reason) });
        return;
      }
      setSent(true);
      setMsg({ tone: "success", text: t("sent", { email: r.data.hint }) });
    });

  const isDigits = method === "phone_digits";
  return (
    <div className="space-y-4">
      <p className="text-ink-soft text-[15px]">
        {isDigits ? t("digitsBody", { firm: firmName }) : t("codeBody", { email: emailHint ?? "" })}
      </p>
      <div aria-live="polite">{msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}</div>
      {!isDigits && !sent ? (
        <Button onClick={send} loading={pending} className="w-full sm:w-auto">
          <Mail aria-hidden /> {t("send")}
        </Button>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            verify();
          }}
        >
          <Field label={isDigits ? t("digitsLabel") : t("codeLabel")} htmlFor="buyer-answer">
            <Input
              id="buyer-answer"
              inputMode="numeric"
              autoComplete={isDigits ? "off" : "one-time-code"}
              pattern={isDigits ? "\\d{4}" : "\\d{6}"}
              maxLength={isDigits ? 4 : 6}
              required
              value={value}
              onChange={(e) => setValue(e.target.value.replace(/\D/g, ""))}
              className="max-w-48 text-center text-[20px] tracking-[0.4em]"
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={pending}>
              <KeyRound aria-hidden /> {t("open")}
            </Button>
            {!isDigits ? (
              <Button type="button" variant="ghost" onClick={send} disabled={pending}>
                {t("resend")}
              </Button>
            ) : null}
          </div>
        </form>
      )}
    </div>
  );
}

export function BuyerSignOut({ token }: { token: string }) {
  const t = useTranslations("buyer.page");
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      variant="secondary"
      size="sm"
      loading={pending}
      onClick={() =>
        start(async () => {
          await signOutBuyerAction({ token });
          router.refresh();
        })
      }
    >
      <LogOut aria-hidden /> {t("signOut")}
    </Button>
  );
}
