"use client";
import { hardNavigate } from "@/lib/navigate";
import { ArrowLeft, Mail, Smartphone } from "lucide-react";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { authClient } from "@/lib/auth-client";
import { normalizePhone } from "@/lib/phone";

export function SignInForm({ next }: { next: string }) {
  const t = useTranslations("auth");
  return (
    <Tabs defaultValue="email">
      <TabsList className="mb-5 w-full">
        <TabsTrigger value="email" className="flex-1">
          <Mail className="mr-1.5 size-4" aria-hidden /> {t("useEmail")}
        </TabsTrigger>
        <TabsTrigger value="phone" className="flex-1">
          <Smartphone className="mr-1.5 size-4" aria-hidden /> {t("usePhone")}
        </TabsTrigger>
      </TabsList>
      <TabsContent value="email">
        <OtpFlow kind="email" next={next} />
      </TabsContent>
      <TabsContent value="phone">
        <OtpFlow kind="phone" next={next} />
      </TabsContent>
    </Tabs>
  );
}

function OtpFlow({ kind, next }: { kind: "email" | "phone"; next: string }) {
  const t = useTranslations("auth");
  const te = useTranslations("errors");
  const [stage, setStage] = useState<"id" | "code">("id");
  const [id, setId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const send = () =>
    start(async () => {
      setError(null);
      if (kind === "email") {
        const r = await authClient.emailOtp.sendVerificationOtp({
          email: id.trim(),
          type: "sign-in",
        });
        if (r.error) return setError(r.error.status === 429 ? te("rate_limited") : te("internal"));
      } else {
        const e164 = normalizePhone(id);
        if (!e164) return setError(te("validation"));
        setId(e164);
        const r = await authClient.phoneNumber.sendOtp({ phoneNumber: e164 });
        if (r.error) return setError(r.error.status === 429 ? te("rate_limited") : te("internal"));
      }
      setStage("code");
    });

  const verify = (code: string) =>
    start(async () => {
      setError(null);
      const r =
        kind === "email"
          ? await authClient.signIn.emailOtp({ email: id.trim(), otp: code })
          : await authClient.phoneNumber.verify({ phoneNumber: id, code });
      if (r.error) return setError(r.error.status === 429 ? te("rate_limited") : t("invalidCode"));
      hardNavigate(next);
    });

  if (stage === "id") {
    return (
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {kind === "email" ? (
          <Field label={t("email")} htmlFor="signin-email">
            <Input
              id="signin-email"
              type="email"
              autoComplete="email"
              inputMode="email"
              required
              value={id}
              onChange={(e) => setId(e.target.value)}
              placeholder="you@yourfirm.in"
            />
          </Field>
        ) : (
          <Field label={t("phone")} htmlFor="signin-phone" hint={t("phoneHint")}>
            <div className="flex gap-2">
              <span className="glass-inset text-ink-soft inline-flex h-10 items-center rounded-[var(--radius-control)] px-3 text-[15px]">
                +91
              </span>
              <Input
                id="signin-phone"
                type="tel"
                autoComplete="tel-national"
                inputMode="tel"
                required
                value={id}
                onChange={(e) => setId(e.target.value)}
                placeholder="98765 43210"
              />
            </div>
          </Field>
        )}
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button type="submit" size="lg" className="w-full" loading={pending}>
          {t("sendCode")}
        </Button>
      </form>
    );
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        verify(String(new FormData(e.currentTarget).get("code") ?? ""));
      }}
    >
      <Alert tone="info">
        {kind === "email" ? t("codeSentEmail", { email: id }) : t("codeSentPhone", { phone: id })}
      </Alert>
      <Field label={t("code")} htmlFor={`code-${kind}`}>
        <Input
          id={`code-${kind}`}
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
          autoFocus
          className="text-center text-[20px] tracking-[0.4em]"
        />
      </Field>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" size="lg" className="w-full" loading={pending}>
        {t("verify")}
      </Button>
      <div className="flex justify-between text-[13px]">
        <button
          type="button"
          className="text-ink-soft hover:text-brand-900 inline-flex h-10 items-center gap-1"
          onClick={() => {
            setStage("id");
            setError(null);
          }}
        >
          <ArrowLeft className="size-4" aria-hidden />{" "}
          {kind === "email" ? t("changeEmail") : t("changePhone")}
        </button>
        <button
          type="button"
          className="text-brand-700 h-10 hover:underline"
          onClick={send}
          disabled={pending}
        >
          {t("resend")}
        </button>
      </div>
    </form>
  );
}
