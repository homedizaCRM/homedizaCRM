"use client";
import { Zap } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { createLeadAction } from "@/server/actions/leads";
import type { ActionResult } from "@/server/ops/errors";
import { LEAD_SOURCES, type ConsentSource, type LeadSource } from "@/lib/lead-options";

/** How the person agreed, guessed from where the lead came from. */
const CONSENT_FROM: Partial<Record<LeadSource, ConsentSource>> = {
  walk_in: "walk_in",
  website: "form",
  social: "form",
  campaign: "form",
  portal: "portal",
  channel_partner: "channel_partner",
};

type Result = Awaited<ReturnType<typeof createLeadAction>>;

/**
 * Quick add for phones and busy site offices: name, mobile and source only. The rest can be filled
 * in on the lead later. Duplicates send the user to the full form, which handles them properly.
 */
export function QuickAddLead() {
  const t = useTranslations("leads.quick");
  const tf = useTranslations("leads.form");
  const tl = useTranslations("leads");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [res, setRes] = useState<Result | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [source, setSource] = useState<LeadSource>("walk_in");
  const [agreed, setAgreed] = useState(false);

  const failed = res && !res.ok ? (res as Extract<ActionResult<unknown>, { ok: false }>) : null;
  const fieldErr = (k: string) => failed?.error.fieldErrors?.[k]?.[0];
  const duplicate = res && res.ok && res.data.status === "duplicate";

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (!v) setRes(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="secondary">
          <Zap aria-hidden /> {t("button")}
        </Button>
      </DialogTrigger>
      <DialogContent title={t("title")} description={t("body")} closeLabel={tc("close")}>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await createLeadAction({
                contact: { name: name.trim(), phone: phone.trim() || null },
                lead: { source },
                consent: {
                  source: CONSENT_FROM[source] ?? "call",
                  purposes: ["servicing"],
                  // `false` is refused by the server with a field error, as intended.
                  confirmed: agreed as true,
                },
              } as Parameters<typeof createLeadAction>[0]);
              setRes(r);
              if (r.ok && r.data.status !== "duplicate") router.push(`/leads/${r.data.leadId}`);
            });
          }}
        >
          {failed && !failed.error.fieldErrors ? (
            <Alert tone="error">
              {failed.error.code === "validation" && failed.error.message
                ? failed.error.message
                : te(failed.error.code)}
            </Alert>
          ) : null}
          {duplicate ? (
            <Alert tone="info">
              {t("duplicate")}{" "}
              <Link href="/leads/new" className="tap-area text-brand-900 font-medium underline">
                {t("fullForm")}
              </Link>
            </Alert>
          ) : null}
          <Field label={tf("name")} htmlFor="qa-name" error={fieldErr("contact.name")}>
            <Input
              id="qa-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
              maxLength={120}
            />
          </Field>
          <Field
            label={tf("phone")}
            htmlFor="qa-phone"
            hint={tf("phoneHint")}
            error={fieldErr("contact.phone")}
          >
            <Input
              id="qa-phone"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={20}
            />
          </Field>
          <Field label={tf("source")} htmlFor="qa-source">
            <Select
              id="qa-source"
              value={source}
              onChange={(e) => setSource(e.target.value as LeadSource)}
            >
              {LEAD_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {tl(`sources.${s}`)}
                </option>
              ))}
            </Select>
          </Field>
          <label className="text-ink-soft flex items-start gap-3 text-[14px]">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              className="accent-brand-900 mt-0.5 size-5"
            />
            <span>{t("consent")}</span>
          </label>
          {fieldErr("consent.confirmed") ? (
            <p className="text-[13px] text-rose-700">{fieldErr("consent.confirmed")}</p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link href="/leads/new" className="text-ink-muted hover:text-brand-900 text-[13px]">
              {t("fullForm")}
            </Link>
            <Button type="submit" disabled={pending}>
              {tf("save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
