"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { authClient } from "@/lib/auth-client";
import { hardNavigate } from "@/lib/navigate";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/password-rules";

const linkClass =
  "text-brand-700 hover:text-brand-900 inline-flex min-h-10 items-center rounded-lg hover:underline focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none";

/** Same-site relative paths only, so `next` cannot be an open redirect. */
const withNext = (path: string, next: string) =>
  next === "/today" ? path : `${path}?next=${encodeURIComponent(next)}`;

export function SignInForm({ next }: { next: string }) {
  const t = useTranslations("auth");
  const te = useTranslations("errors");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        start(async () => {
          setError(null);
          const r = await authClient.signIn.email({
            email: String(f.get("email") ?? "").trim(),
            password: String(f.get("password") ?? ""),
          });
          if (r.error)
            return setError(r.error.status === 429 ? te("rate_limited") : t("invalidLogin"));
          hardNavigate(next);
        });
      }}
    >
      <Field label={t("email")} htmlFor="signin-email">
        <Input
          id="signin-email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          placeholder="you@yourfirm.in"
        />
      </Field>
      <Field label={t("password")} htmlFor="signin-password">
        <Input
          id="signin-password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={PASSWORD_MAX}
        />
      </Field>
      <div className="-mt-2 flex justify-end text-[13px]">
        <Link href="/forgot-password" className={linkClass}>
          {t("forgot")}
        </Link>
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" size="lg" className="w-full" loading={pending}>
        {t("signIn")}
      </Button>
      <p className="text-ink-soft text-center text-[14px]">
        {t("noAccount")}{" "}
        <Link href={withNext("/sign-up", next)} className={linkClass}>
          {t("createAccount")}
        </Link>
      </p>
    </form>
  );
}

export function SignUpForm({ next }: { next: string }) {
  const t = useTranslations("auth");
  const te = useTranslations("errors");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        start(async () => {
          setError(null);
          const r = await authClient.signUp.email({
            name: String(f.get("name") ?? "").trim(),
            email: String(f.get("email") ?? "").trim(),
            password: String(f.get("password") ?? ""),
          });
          if (r.error) {
            if (r.error.status === 429) return setError(te("rate_limited"));
            if (r.error.code === "USER_ALREADY_EXISTS" || r.error.status === 422)
              return setError(t("emailTaken"));
            return setError(t("signUpFailed", { min: PASSWORD_MIN }));
          }
          hardNavigate(next);
        });
      }}
    >
      <Field label={t("name")} htmlFor="signup-name">
        <Input id="signup-name" name="name" autoComplete="name" required maxLength={120} />
      </Field>
      <Field label={t("email")} htmlFor="signup-email">
        <Input
          id="signup-email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          placeholder="you@yourfirm.in"
        />
      </Field>
      <NewPasswordField id="signup-password" />
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" size="lg" className="w-full" loading={pending}>
        {t("createAccount")}
      </Button>
      <p className="text-ink-soft text-center text-[14px]">
        {t("haveAccount")}{" "}
        <Link href={withNext("/sign-in", next)} className={linkClass}>
          {t("signIn")}
        </Link>
      </p>
    </form>
  );
}

function NewPasswordField({ id }: { id: string }) {
  const t = useTranslations("auth");
  return (
    <Field label={t("newPassword")} htmlFor={id} hint={t("passwordHint", { min: PASSWORD_MIN })}>
      <Input
        id={id}
        name="password"
        type="password"
        autoComplete="new-password"
        required
        minLength={PASSWORD_MIN}
        maxLength={PASSWORD_MAX}
      />
    </Field>
  );
}

export function ForgotPasswordForm() {
  const t = useTranslations("auth");
  const te = useTranslations("errors");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (sent) return <Alert tone="info">{t("resetSent")}</Alert>;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        start(async () => {
          setError(null);
          const r = await authClient.requestPasswordReset({
            email: String(f.get("email") ?? "").trim(),
            redirectTo: "/reset-password",
          });
          // Same answer whether or not the account exists.
          if (r.error?.status === 429) return setError(te("rate_limited"));
          setSent(true);
        });
      }}
    >
      <Field label={t("email")} htmlFor="forgot-email">
        <Input
          id="forgot-email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
        />
      </Field>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" size="lg" className="w-full" loading={pending}>
        {t("sendResetLink")}
      </Button>
      <p className="text-center text-[14px]">
        <Link href="/sign-in" className={linkClass}>
          {t("backToSignIn")}
        </Link>
      </p>
    </form>
  );
}

export function ResetPasswordForm({ token }: { token: string | null }) {
  const t = useTranslations("auth");
  const te = useTranslations("errors");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!token)
    return (
      <div className="space-y-4">
        <Alert tone="error">{t("resetInvalid")}</Alert>
        <Link href="/forgot-password" className={linkClass}>
          {t("sendResetLink")}
        </Link>
      </div>
    );
  if (done)
    return (
      <div className="space-y-4">
        <Alert tone="info">{t("resetDone")}</Alert>
        <Button asChild size="lg" className="w-full">
          <Link href="/sign-in">{t("signIn")}</Link>
        </Button>
      </div>
    );
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const password = String(f.get("password") ?? "");
        if (password !== String(f.get("confirm") ?? "")) return setError(t("passwordsDiffer"));
        start(async () => {
          setError(null);
          const r = await authClient.resetPassword({ newPassword: password, token });
          if (r.error)
            return setError(r.error.status === 429 ? te("rate_limited") : t("resetInvalid"));
          setDone(true);
        });
      }}
    >
      <NewPasswordField id="reset-password" />
      <Field label={t("confirmPassword")} htmlFor="reset-confirm">
        <Input
          id="reset-confirm"
          name="confirm"
          type="password"
          autoComplete="new-password"
          required
          minLength={PASSWORD_MIN}
          maxLength={PASSWORD_MAX}
        />
      </Field>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button type="submit" size="lg" className="w-full" loading={pending}>
        {t("savePassword")}
      </Button>
    </form>
  );
}
