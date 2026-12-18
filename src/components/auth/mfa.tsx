"use client";
import { hardNavigate } from "@/lib/navigate";
import { ShieldCheck } from "lucide-react";

import { useTranslations } from "next-intl";
import QRCode from "qrcode";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { confirmMfaEnrolment, startMfaEnrolment, verifyMfa } from "@/server/actions/account";

export function MfaEnrol({ required }: { required: boolean }) {
  const t = useTranslations("mfa");
  const te = useTranslations("errors");
  const [setup, setSetup] = useState<{ qr: string; secret: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (codes) {
    return (
      <div className="space-y-4">
        <h2 className="text-brand-900 text-xl font-semibold">{t("backupTitle")}</h2>
        <p className="text-ink-muted text-[14px]">{t("backupBody")}</p>
        <ul
          className="glass-inset grid grid-cols-2 gap-2 rounded-[var(--radius-control)] p-4 font-mono text-[15px] tracking-wider"
          data-testid="backup-codes"
        >
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <Button size="lg" className="w-full" onClick={() => hardNavigate("/today")}>
          {t("done")}
        </Button>
      </div>
    );
  }

  if (!setup) {
    return (
      <div className="space-y-4">
        <p className="text-ink-muted text-[14px]">
          {required ? t("enrolBody") : t("optionalBody")}
        </p>
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button
          size="lg"
          className="w-full"
          loading={pending}
          onClick={() =>
            start(async () => {
              const r = await startMfaEnrolment({});
              if (!r.ok)
                return setError(r.error.code === "conflict" ? r.error.message : te(r.error.code));
              setSetup({
                qr: await QRCode.toDataURL(r.data.uri, {
                  margin: 1,
                  width: 220,
                  color: { dark: "#0B3D35", light: "#FFFFFF" },
                }),
                secret: r.data.secret,
              });
            })
          }
        >
          <ShieldCheck aria-hidden /> {t("start")}
        </Button>
      </div>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const code = String(new FormData(e.currentTarget).get("code") ?? "");
        start(async () => {
          const r = await confirmMfaEnrolment({ code });
          if (!r.ok) return setError(r.error.fieldErrors?.code?.[0] ?? te(r.error.code));
          setCodes(r.data.backupCodes);
        });
      }}
    >
      <p className="text-ink-muted text-[14px]">{t("enrolBody")}</p>
      <div className="flex justify-center">
        {/* eslint-disable-next-line @next/next/no-img-element -- data URL generated locally */}
        <img
          src={setup.qr}
          alt={t("qrAlt")}
          width={220}
          height={220}
          className="border-line rounded-[var(--radius-media)] border bg-white p-2"
        />
      </div>
      <div>
        <p className="text-ink-muted text-[12px]">{t("manualKey")}</p>
        <p
          className="glass-inset mt-1 rounded-[var(--radius-control)] px-3 py-2 font-mono text-[13px] break-all"
          data-testid="totp-secret"
        >
          {setup.secret}
        </p>
      </div>
      <Field label={t("enterCode")} htmlFor="mfa-code">
        <Input
          id="mfa-code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
          className="text-center text-[20px] tracking-[0.4em]"
        />
      </Field>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" size="lg" className="w-full" loading={pending}>
        {t("confirm")}
      </Button>
    </form>
  );
}

export function MfaVerify() {
  const t = useTranslations("mfa");
  const te = useTranslations("errors");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const code = String(new FormData(e.currentTarget).get("code") ?? "");
        start(async () => {
          const r = await verifyMfa({ code });
          if (!r.ok)
            return setError(r.error.code === "validation" ? r.error.message : te(r.error.code));
          hardNavigate("/today");
        });
      }}
    >
      <p className="text-ink-muted text-[14px]">{t("verifyBody")}</p>
      <Field label={t("codeOrBackup")} htmlFor="mfa-verify">
        <Input
          id="mfa-verify"
          name="code"
          autoComplete="one-time-code"
          required
          autoFocus
          className="text-center text-[20px] tracking-[0.3em]"
        />
      </Field>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" size="lg" className="w-full" loading={pending}>
        {t("verify")}
      </Button>
    </form>
  );
}
