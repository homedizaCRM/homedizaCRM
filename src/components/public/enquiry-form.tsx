"use client";
import { CheckCircle2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { submitPublicForm } from "@/server/actions/inbound";
import type { WebFormConfig } from "@/server/db/schema/inbound";

export function EnquiryForm({
  token,
  firm,
  form,
  initiallySent,
}: {
  token: string;
  firm: string;
  form: WebFormConfig;
  initiallySent: boolean;
}) {
  const t = useTranslations("publicForm");
  const te = useTranslations("errors");
  const [sent, setSent] = useState(initiallySent);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  if (sent)
    return (
      <div className="glass-shine rounded-[var(--radius-card)] p-8 text-center" role="status">
        <CheckCircle2 className="text-brand-600 mx-auto size-12" aria-hidden />
        <p className="text-brand-900 mt-3 text-[18px] font-semibold">
          {form.thanks ?? t("thanks")}
        </p>
        <Button variant="outline" className="mt-5" onClick={() => setSent(false)}>
          {t("another")}
        </Button>
      </div>
    );

  return (
    <form
      className="glass-shine space-y-4 rounded-[var(--radius-card)] p-6"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const s = (k: string) => (fd.get(k) as string | null) ?? null;
        start(async () => {
          const r = await submitPublicForm({
            token,
            name: s("name") ?? "",
            phone: s("phone") ?? "",
            email: s("email"),
            budget: s("budget"),
            message: s("message"),
            consentContact: fd.get("consentContact") === "on" ? true : (false as unknown as true),
            consentWhatsapp: fd.get("consentWhatsapp") === "on",
            consentMarketing: fd.get("consentMarketing") === "on",
            website: s("website") ?? undefined,
          });
          if (r.ok) {
            setSent(true);
            setError(null);
          } else {
            setFieldErrors(r.error.fieldErrors ?? {});
            setError(r.error.code === "validation" ? r.error.message : te(r.error.code));
          }
        });
      }}
    >
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Field label={t("name")} htmlFor="ef-name" error={fieldErrors.name?.[0]}>
        <Input
          id="ef-name"
          name="name"
          autoComplete="name"
          required
          minLength={2}
          maxLength={120}
        />
      </Field>
      <Field label={t("phone")} htmlFor="ef-phone" error={fieldErrors.phone?.[0]}>
        <Input
          id="ef-phone"
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          required
          maxLength={24}
        />
      </Field>
      {form.askEmail ? (
        <Field label={t("email")} htmlFor="ef-email">
          <Input id="ef-email" name="email" type="email" autoComplete="email" maxLength={200} />
        </Field>
      ) : null}
      {form.askBudget ? (
        <Field label={t("budget")} htmlFor="ef-budget" hint={t("budgetHint")}>
          <Input id="ef-budget" name="budget" maxLength={40} />
        </Field>
      ) : null}
      {form.askMessage ? (
        <Field label={t("message")} htmlFor="ef-message">
          <Textarea id="ef-message" name="message" rows={3} maxLength={1000} />
        </Field>
      ) : null}
      {/* Honeypot: hidden from people, filled by bots. */}
      <input name="website" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" />
      <div className="space-y-2.5 text-[13px]">
        <label className="flex items-start gap-2.5">
          <input
            type="checkbox"
            name="consentContact"
            required
            className="accent-brand-800 mt-0.5 size-4"
          />
          <span>{t("consentContact", { firm })}</span>
        </label>
        <label className="flex items-start gap-2.5">
          <input
            type="checkbox"
            name="consentWhatsapp"
            className="accent-brand-800 mt-0.5 size-4"
          />
          <span>{t("consentWhatsapp")}</span>
        </label>
        <label className="flex items-start gap-2.5">
          <input
            type="checkbox"
            name="consentMarketing"
            className="accent-brand-800 mt-0.5 size-4"
          />
          <span>{t("consentMarketing")}</span>
        </label>
      </div>
      <Button type="submit" size="lg" className="w-full" loading={pending}>
        {pending ? t("sending") : t("submit")}
      </Button>
      <p className="text-ink-muted text-[12px]">{t("privacy", { firm })}</p>
    </form>
  );
}
