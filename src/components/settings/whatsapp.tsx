"use client";
import { MessageCircle, PhoneCall, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import {
  createTemplateAction,
  deleteTemplateAction,
  rotateHookAction,
  setCallPhoneAction,
  updateTelephonyAction,
  updateTemplateAction,
  updateWhatsappAction,
} from "@/server/actions/followups";
import type { IntegrationSettings } from "@/server/queries/followups";
import {
  TEMPLATE_CATEGORIES,
  TEMPLATE_FIELDS,
  TEMPLATE_LANGUAGES,
  type TemplateCategory,
  type TemplateField,
  type TemplateLanguage,
} from "@/lib/followup-options";
import { CopyField } from "./sources";

type Tpl = IntegrationSettings["templates"][number];

const countPlaceholders = (body: string) => {
  let max = 0;
  for (const m of body.matchAll(/\{\{(\d+)\}\}/g)) max = Math.max(max, Number(m[1]));
  return max;
};

export function WhatsappPanel({ data }: { data: IntegrationSettings }) {
  const t = useTranslations("followups.settings");
  const [tpl, setTpl] = useState<Tpl | "new" | null>(null);
  const { run, pending, error } = useRun();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-ink-muted mt-1 text-[14px]">{t("description")}</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <WhatsappCard data={data} />
        <TelephonyCard data={data} />
      </div>
      <Card className="p-5 sm:p-6">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-brand-900 text-[17px] font-semibold">{t("templatesTitle")}</h2>
            <p className="text-ink-muted mt-1 max-w-2xl text-[13px]">
              {t("templatesHelp", { example: "{{1}}" })}
            </p>
          </div>
          {data.can.manage ? (
            <Button onClick={() => setTpl("new")}>
              <Plus aria-hidden /> {t("addTemplate")}
            </Button>
          ) : null}
        </div>
        {error ? <Alert tone="error">{error}</Alert> : null}
        {data.templates.length ? (
          <ul className="divide-line divide-y">
            {data.templates.map((x) => (
              <li
                key={x.id}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start"
                data-testid="template-row"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-ink flex flex-wrap items-center gap-2 text-[15px] font-medium">
                    {x.label}
                    <span className="text-ink-muted font-mono text-[12px]">{x.name}</span>
                    <StatusChip tone={x.active ? "emerald" : "neutral"} dot={false}>
                      {t(`languages.${x.language}`)} · {t(`categories.${x.category}`)}
                    </StatusChip>
                  </p>
                  <p className="text-ink-soft mt-1 text-[13px] whitespace-pre-wrap">{x.body}</p>
                </div>
                {data.can.manage ? (
                  <div className="flex shrink-0 gap-1">
                    <Button size="sm" variant="secondary" onClick={() => setTpl(x)}>
                      {t("editTemplate")}
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="text-rose-700"
                      aria-label={t("deleteTemplate")}
                      disabled={pending}
                      onClick={() =>
                        confirm(t("deleteConfirm")) &&
                        run(() => deleteTemplateAction({ templateId: x.id }))
                      }
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-muted text-[14px]">{t("noTemplates")}</p>
        )}
      </Card>
      {tpl ? (
        <TemplateDialog initial={tpl === "new" ? null : tpl} onClose={() => setTpl(null)} />
      ) : null}
    </div>
  );
}

function ModeChip({ mode }: { mode: "cloud" | "test" | "off" | "bridge" | "none" }) {
  const t = useTranslations("followups.settings");
  return mode === "cloud" || mode === "bridge" ? (
    <StatusChip tone="emerald">{t("waConnected")}</StatusChip>
  ) : mode === "test" ? (
    <StatusChip tone="amber">{t("waTest")}</StatusChip>
  ) : (
    <StatusChip tone="neutral">{t("waOff")}</StatusChip>
  );
}

function WhatsappCard({ data }: { data: IntegrationSettings }) {
  const t = useTranslations("followups.settings");
  const w = data.whatsapp;
  const { run, pending, error } = useRun();
  const [phoneNumberId, setId] = useState(w.phoneNumberId);
  const [token, setToken] = useState("");
  const [appSecret, setSecret] = useState("");
  const sent = (w.sent30.sent ?? 0) + (w.sent30.delivered ?? 0) + (w.sent30.read ?? 0);
  return (
    <Card className="space-y-4 p-5 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-brand-900 flex items-center gap-2 text-[17px] font-semibold">
          <MessageCircle className="text-whatsapp size-5" aria-hidden /> {t("waTitle")}
        </h2>
        <ModeChip mode={w.mode} />
      </div>
      <p className="text-ink-muted text-[13px]">{t("waHelp")}</p>
      <p className="text-ink-soft text-[13px]">
        {t("sent30", { sent, failed: w.sent30.failed ?? 0 })}
      </p>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {data.can.manage ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => updateWhatsappAction({ phoneNumberId, token, appSecret }),
              () => {
                setToken("");
                setSecret("");
              },
            );
          }}
        >
          <Field label={t("phoneNumberId")} htmlFor="wa-id">
            <Input
              id="wa-id"
              inputMode="numeric"
              value={phoneNumberId}
              onChange={(e) => setId(e.target.value.replace(/\D/g, ""))}
            />
          </Field>
          <Field
            label={t("token")}
            htmlFor="wa-token"
            {...(w.tokenSet ? { hint: t("secretSet") } : {})}
          >
            <Input
              id="wa-token"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </Field>
          <Field
            label={t("appSecret")}
            htmlFor="wa-secret"
            {...(w.appSecretSet ? { hint: t("secretSet") } : {})}
          >
            <Input
              id="wa-secret"
              type="password"
              autoComplete="off"
              value={appSecret}
              onChange={(e) => setSecret(e.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={pending}>
              {t("save")}
            </Button>
            {w.mode === "cloud" ? (
              <Button
                type="button"
                variant="ghost"
                className="text-rose-700"
                disabled={pending}
                onClick={() =>
                  run(() =>
                    updateWhatsappAction({
                      phoneNumberId: "",
                      token: "",
                      appSecret: "",
                      disconnect: true,
                    }),
                  )
                }
              >
                {t("disconnect")}
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
      {w.hookUrl ? (
        <div className="space-y-3">
          <CopyField id="wa-hook" label={t("hookUrl")} value={w.hookUrl} />
          {w.verifyToken ? (
            <CopyField id="wa-verify" label={t("verifyToken")} value={w.verifyToken} />
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() =>
              confirm(t("rotateConfirm")) && run(() => rotateHookAction({ kind: "wa" }))
            }
          >
            <RefreshCw aria-hidden /> {t("rotate")}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

function TelephonyCard({ data }: { data: IntegrationSettings }) {
  const t = useTranslations("followups.settings");
  const c = data.telephony;
  const { run, pending, error } = useRun();
  const [f, setF] = useState({
    provider: c.provider,
    accountSid: c.accountSid,
    subdomain: c.subdomain,
    callerId: c.callerId,
    apiKey: "",
    apiToken: "",
  });
  return (
    <Card className="space-y-4 p-5 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-brand-900 flex items-center gap-2 text-[17px] font-semibold">
          <PhoneCall className="text-brand-700 size-5" aria-hidden /> {t("telTitle")}
        </h2>
        <ModeChip
          mode={c.provider === "exotel" ? "bridge" : c.mode === "bridge" ? "test" : "none"}
        />
      </div>
      <p className="text-ink-muted text-[13px]">{t("telHelp")}</p>
      {c.provider === "none" && c.mode === "bridge" ? (
        <Alert tone="info">{t("telTest")}</Alert>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      {data.can.manage ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => updateTelephonyAction(f),
              () => setF({ ...f, apiKey: "", apiToken: "" }),
            );
          }}
        >
          <Field label={t("provider")} htmlFor="tel-provider">
            <Select
              id="tel-provider"
              value={f.provider}
              onChange={(e) => setF({ ...f, provider: e.target.value as "none" | "exotel" })}
            >
              <option value="none">{t("providers.none")}</option>
              <option value="exotel">{t("providers.exotel")}</option>
            </Select>
          </Field>
          {f.provider === "exotel" ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t("accountSid")} htmlFor="tel-sid">
                  <Input
                    id="tel-sid"
                    value={f.accountSid}
                    onChange={(e) => setF({ ...f, accountSid: e.target.value })}
                  />
                </Field>
                <Field label={t("subdomain")} htmlFor="tel-region">
                  <Select
                    id="tel-region"
                    value={f.subdomain}
                    onChange={(e) => setF({ ...f, subdomain: e.target.value })}
                  >
                    {(
                      [
                        ["api.exotel.com", "singapore"],
                        ["api.in.exotel.com", "mumbai"],
                      ] as const
                    ).map(([host, key]) => (
                      <option key={host} value={host}>
                        {t(`regions.${key}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field label={t("callerId")} htmlFor="tel-caller">
                <Input
                  id="tel-caller"
                  inputMode="tel"
                  value={f.callerId}
                  onChange={(e) => setF({ ...f, callerId: e.target.value.replace(/[^\d+]/g, "") })}
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label={t("apiKey")}
                  htmlFor="tel-key"
                  {...(c.keySet ? { hint: t("secretSet") } : {})}
                >
                  <Input
                    id="tel-key"
                    type="password"
                    autoComplete="off"
                    value={f.apiKey}
                    onChange={(e) => setF({ ...f, apiKey: e.target.value })}
                  />
                </Field>
                <Field
                  label={t("apiToken")}
                  htmlFor="tel-token"
                  {...(c.keySet ? { hint: t("secretSet") } : {})}
                >
                  <Input
                    id="tel-token"
                    type="password"
                    autoComplete="off"
                    value={f.apiToken}
                    onChange={(e) => setF({ ...f, apiToken: e.target.value })}
                  />
                </Field>
              </div>
            </>
          ) : null}
          <Button type="submit" disabled={pending}>
            {t("save")}
          </Button>
        </form>
      ) : null}
      {c.hookUrl && c.provider === "exotel" ? (
        <div className="space-y-2">
          <CopyField id="tel-hook" label={t("telHook")} value={c.hookUrl} />
          <Button
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() =>
              confirm(t("rotateConfirm")) && run(() => rotateHookAction({ kind: "tel" }))
            }
          >
            <RefreshCw aria-hidden /> {t("rotate")}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

function TemplateDialog({ initial, onClose }: { initial: Tpl | null; onClose: () => void }) {
  const t = useTranslations("followups.settings");
  const { run, pending, error, fieldErr } = useRun();
  const [v, setV] = useState({
    name: initial?.name ?? "",
    label: initial?.label ?? "",
    language: (initial?.language ?? "en") as TemplateLanguage,
    category: (initial?.category ?? "utility") as TemplateCategory,
    body: initial?.body ?? "",
    variables: (initial?.variables ?? []).map((x) => ({
      field: x.field,
      fallback: x.fallback ?? "",
    })),
    active: initial?.active ?? true,
  });
  const n = countPlaceholders(v.body);
  const vars = Array.from(
    { length: n },
    (_, i) => v.variables[i] ?? { field: "lead.first_name" as TemplateField, fallback: "" },
  );
  const save = () => {
    const body = {
      ...v,
      variables: vars.map((x) => ({ field: x.field, fallback: x.fallback || null })),
    };
    run(
      () =>
        initial
          ? updateTemplateAction({ templateId: initial.id, ...body })
          : createTemplateAction(body),
      onClose,
    );
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={initial ? t("editTemplate") : t("addTemplate")} className="max-w-2xl">
        <form
          className="max-h-[70vh] space-y-4 overflow-y-auto pr-1"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("label")} htmlFor="tpl-label" error={fieldErr("label")}>
              <Input
                id="tpl-label"
                value={v.label}
                maxLength={60}
                required
                onChange={(e) => setV({ ...v, label: e.target.value })}
              />
            </Field>
            <Field label={t("name")} htmlFor="tpl-name" error={fieldErr("name")}>
              <Input
                id="tpl-name"
                value={v.name}
                className="font-mono"
                required
                onChange={(e) =>
                  setV({ ...v, name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })
                }
              />
            </Field>
            <Field label={t("language")} htmlFor="tpl-lang">
              <Select
                id="tpl-lang"
                value={v.language}
                onChange={(e) => setV({ ...v, language: e.target.value as TemplateLanguage })}
              >
                {TEMPLATE_LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {t(`languages.${l}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("category")} htmlFor="tpl-cat">
              <Select
                id="tpl-cat"
                value={v.category}
                onChange={(e) => setV({ ...v, category: e.target.value as TemplateCategory })}
              >
                {TEMPLATE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t(`categories.${c}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field
            label={t("body")}
            htmlFor="tpl-body"
            error={fieldErr("body") ?? fieldErr("variables")}
          >
            <Textarea
              id="tpl-body"
              rows={4}
              maxLength={1024}
              required
              value={v.body}
              onChange={(e) => setV({ ...v, body: e.target.value })}
            />
          </Field>
          {vars.length ? (
            <fieldset className="glass-inset space-y-3 rounded-[var(--radius-media)] p-3">
              <legend className="text-ink-soft px-1 text-[13px] font-medium">
                {t("variables")}
              </legend>
              {vars.map((x, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-2">
                  <Field label={t("variable", { n: i + 1 })} htmlFor={`tpl-var-${i}`}>
                    <Select
                      id={`tpl-var-${i}`}
                      value={x.field}
                      onChange={(e) => {
                        const next = [...vars];
                        next[i] = { ...x, field: e.target.value as TemplateField };
                        setV({ ...v, variables: next });
                      }}
                    >
                      {TEMPLATE_FIELDS.map((fld) => (
                        <option key={fld} value={fld}>
                          {t(`fields.${fld}`)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label={t("fallback")} htmlFor={`tpl-fb-${i}`}>
                    <Input
                      id={`tpl-fb-${i}`}
                      maxLength={60}
                      value={x.fallback}
                      onChange={(e) => {
                        const next = [...vars];
                        next[i] = { ...x, fallback: e.target.value };
                        setV({ ...v, variables: next });
                      }}
                    />
                  </Field>
                </div>
              ))}
            </fieldset>
          ) : null}
          <label className="flex min-h-10 items-center justify-between text-[14px]">
            <span className="text-ink">{t("active")}</span>
            <Switch
              checked={v.active}
              onCheckedChange={(a) => setV({ ...v, active: a })}
              aria-label={t("active")}
            />
          </label>
          <Button type="submit" className="w-full" disabled={pending}>
            {t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Settings → Security: the member's own mobile, rung first on bridge calls. */
export function MyPhoneCard({ masked }: { masked: string | null }) {
  const t = useTranslations("followups.settings");
  const { run, pending, error } = useRun();
  const [phone, setPhone] = useState("");
  const [saved, setSaved] = useState(false);
  return (
    <Card className="space-y-3 p-5 sm:p-6">
      <h2 className="text-brand-900 flex items-center gap-2 text-[17px] font-semibold">
        <PhoneCall className="text-brand-700 size-5" aria-hidden /> {t("myPhone")}
      </h2>
      <p className="text-ink-muted text-[13px]">{t("myPhoneHelp")}</p>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <form
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () => setCallPhoneAction({ phone }),
            () => {
              setPhone("");
              setSaved(true);
            },
          );
        }}
      >
        <Field
          label={t("phone")}
          htmlFor="my-phone"
          className="flex-1"
          {...(masked ? { hint: masked } : {})}
        >
          <Input
            id="my-phone"
            inputMode="tel"
            autoComplete="tel"
            placeholder={masked ?? "98XXXXXX21"}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>
        <Button type="submit" disabled={pending || !phone.trim()}>
          {t("save")}
        </Button>
      </form>
      {saved ? <p className="text-brand-700 text-[12px]">{t("myPhoneSet")}</p> : null}
    </Card>
  );
}
