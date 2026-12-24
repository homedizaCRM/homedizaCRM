"use client";
import { FileText, Mic, ShieldCheck, Square, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert, Avatar } from "@/components/ui/misc";
import {
  addConsentAction,
  addNoteAction,
  deleteNoteAction,
  mergeLeadsAction,
  removeAttachmentAction,
  updateContactAction,
  updateLeadAction,
  uploadAttachmentAction,
  withdrawConsentAction,
} from "@/server/actions/leads";
import { shareWithBuyerAction } from "@/server/actions/buyer-portal";
import { Switch } from "@/components/ui/switch";
import type { ActionResult } from "@/server/ops/errors";
import type { LeadDetail } from "@/server/queries/leads";
import {
  CALL_OUTCOMES,
  VISIT_STATUSES,
  type CallOutcome,
  type VisitStatus,
} from "@/lib/followup-options";
import { formatBhk, formatBudget, formatDate, formatDateTime, formatINR } from "@/lib/format";
import { SNAG_ROOMS, type SnagRoom } from "@/lib/possession";
import {
  BHK_OPTIONS,
  CONSENT_PURPOSES,
  CONSENT_SOURCES,
  LANGUAGES,
  LEAD_PURPOSES,
  LEAD_SOURCES,
  POSSESSION_TIMELINES,
  PROPERTY_TYPES,
  type ConsentPurpose,
  type PropertyType,
} from "@/lib/lead-options";
import { TagInput, ToggleGroup } from "./bits";

/** Run an action, show its error; on success the screen comes back refreshed with the response. */
export function useRun() {
  const te = useTranslations("errors");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<ActionResult<unknown> | null>(null);
  const run = (fn: () => Promise<ActionResult<unknown>>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setRes(r);
      setError(
        r.ok
          ? null
          : r.error.code === "validation" && r.error.message
            ? r.error.message
            : te(r.error.code),
      );
      // The action's response already carries the refreshed screen (defineAction revalidates).
      if (r.ok) after?.();
    });
  const fieldErr = (k: string) => (res && !res.ok ? res.error.fieldErrors?.[k]?.[0] : undefined);
  return { run, pending, error, fieldErr };
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,9rem)_1fr] gap-3 py-2 text-[14px]">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="text-ink min-w-0 break-words">{children}</dd>
    </div>
  );
}

// ---- Requirement ------------------------------------------------------------------------------------

export function RequirementPanel({
  d,
  projectOptions,
}: {
  d: LeadDetail;
  projectOptions: { id: string; name: string }[];
}) {
  const t = useTranslations("leads");
  const td = useTranslations("leads.detail");
  const tw = useTranslations("winback.lost");
  const tf = useTranslations("leads.form");
  const tc = useTranslations("common");
  const l = d.lead;
  const [open, setOpen] = useState(false);
  const { run, pending, error, fieldErr } = useRun();
  const [bhk, setBhk] = useState<number[]>(l.bhk);
  const [types, setTypes] = useState<PropertyType[]>(l.propertyTypes);
  const [localities, setLocalities] = useState<string[]>(l.localities);
  const [tags, setTags] = useState<string[]>(l.tags);
  const [projectIds, setProjectIds] = useState<string[]>(l.projectIds);
  const notSet = <span className="text-ink-muted">{td("notSet")}</span>;
  const amount = (p: bigint | null) => (p === null ? "" : formatINR(p).replace("₹", ""));

  return (
    <Card className="p-5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{td("requirement")}</h2>
        {d.can.update ? (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button size="sm" variant="secondary">
                {tc("edit")}
              </Button>
            </DialogTrigger>
            <DialogContent
              title={td("editRequirement")}
              closeLabel={tc("close")}
              className="max-h-[90vh] max-w-2xl overflow-y-auto"
            >
              <form
                className="grid gap-4 sm:grid-cols-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  const s = (k: string) => {
                    const v = f.get(k);
                    return typeof v === "string" && v.trim() ? v.trim() : null;
                  };
                  run(
                    () =>
                      updateLeadAction({
                        leadId: l.id,
                        source: (s("source") ?? "other") as (typeof LEAD_SOURCES)[number],
                        subSource: s("subSource"),
                        budgetMin: s("budgetMin"),
                        budgetMax: s("budgetMax"),
                        purpose: (s("purpose") ?? "buy") as (typeof LEAD_PURPOSES)[number],
                        possessionTimeline: s("possession") as
                          (typeof POSSESSION_TIMELINES)[number] | null,
                        bhk,
                        propertyTypes: types,
                        localities,
                        tags,
                        projectIds,
                      }),
                    () => setOpen(false),
                  );
                }}
              >
                {error ? (
                  <Alert tone="error" className="sm:col-span-2">
                    {error}
                  </Alert>
                ) : null}
                <Field label={tf("source")} htmlFor="r-source">
                  <Select id="r-source" name="source" defaultValue={l.source}>
                    {LEAD_SOURCES.map((s) => (
                      <option key={s} value={s}>
                        {t(`sources.${s}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={tf("subSource")} htmlFor="r-sub">
                  <Input
                    id="r-sub"
                    name="subSource"
                    defaultValue={l.subSource ?? ""}
                    maxLength={80}
                  />
                </Field>
                <Field
                  label={tf("budgetMin")}
                  htmlFor="r-min"
                  hint={tf("budgetHint")}
                  error={fieldErr("budgetMin")}
                >
                  <Input
                    id="r-min"
                    name="budgetMin"
                    defaultValue={amount(l.budgetMinPaise)}
                    maxLength={30}
                  />
                </Field>
                <Field
                  label={tf("budgetMax")}
                  htmlFor="r-max"
                  hint={tf("budgetHint")}
                  error={fieldErr("budgetMax")}
                >
                  <Input
                    id="r-max"
                    name="budgetMax"
                    defaultValue={amount(l.budgetMaxPaise)}
                    maxLength={30}
                  />
                </Field>
                <Field label={tf("purpose")} htmlFor="r-purpose">
                  <Select id="r-purpose" name="purpose" defaultValue={l.purpose}>
                    {LEAD_PURPOSES.map((p) => (
                      <option key={p} value={p}>
                        {t(`purposes.${p}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={tf("possession")} htmlFor="r-pos">
                  <Select id="r-pos" name="possession" defaultValue={l.possessionTimeline ?? ""}>
                    <option value="">{tf("anyTime")}</option>
                    {POSSESSION_TIMELINES.map((p) => (
                      <option key={p} value={p}>
                        {t(`timelines.${p}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="sm:col-span-2">
                  <p className="text-ink-soft mb-1.5 text-[13px] font-medium">{tf("bhk")}</p>
                  <ToggleGroup
                    name="bhk"
                    label={tf("bhk")}
                    options={BHK_OPTIONS}
                    value={bhk}
                    onChange={setBhk}
                    render={(n) => `${n} BHK`}
                  />
                </div>
                <div className="sm:col-span-2">
                  <p className="text-ink-soft mb-1.5 text-[13px] font-medium">
                    {tf("propertyTypes")}
                  </p>
                  <ToggleGroup
                    name="types"
                    label={tf("propertyTypes")}
                    options={PROPERTY_TYPES}
                    value={types}
                    onChange={setTypes}
                    render={(p) => t(`propertyTypes.${p}`)}
                  />
                </div>
                <Field label={tf("localities")} htmlFor="r-loc" hint={tf("localitiesHint")}>
                  <TagInput id="r-loc" value={localities} onChange={setLocalities} max={10} />
                </Field>
                <Field
                  label={tf("tags")}
                  htmlFor="r-tags"
                  hint={tf("tagsHint")}
                  error={fieldErr("tags.0")}
                >
                  <TagInput id="r-tags" value={tags} onChange={setTags} lowercase />
                </Field>
                {projectOptions.length ? (
                  <div className="sm:col-span-2">
                    <p className="text-ink-soft mb-1.5 text-[13px] font-medium">{tf("projects")}</p>
                    <ToggleGroup
                      name="projects"
                      label={tf("projects")}
                      options={projectOptions.map((p) => p.id)}
                      value={projectIds}
                      onChange={setProjectIds}
                      render={(id) => projectOptions.find((p) => p.id === id)?.name ?? ""}
                    />
                  </div>
                ) : null}
                <div className="flex justify-end gap-2 sm:col-span-2">
                  <Button type="submit" loading={pending} disabled={pending}>
                    {tc("save")}
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
        ) : null}
      </div>
      <dl className="divide-line divide-y">
        <Row label={td("budget")}>
          {l.budgetMinPaise !== null || l.budgetMaxPaise !== null ? (
            <span className="text-brand-900 text-kpi font-semibold">
              {formatBudget(l.budgetMinPaise, l.budgetMaxPaise, l.purpose)}
            </span>
          ) : (
            notSet
          )}
        </Row>
        <Row label={tf("purpose")}>{t(`purposes.${l.purpose}`)}</Row>
        <Row label={tf("bhk")}>{formatBhk(l.bhk) || notSet}</Row>
        <Row label={tf("propertyTypes")}>
          {l.propertyTypes.length
            ? l.propertyTypes.map((p) => t(`propertyTypes.${p}`)).join(", ")
            : notSet}
        </Row>
        <Row label={tf("localities")}>{l.localities.length ? l.localities.join(", ") : notSet}</Row>
        <Row label={tf("possession")}>
          {l.possessionTimeline ? t(`timelines.${l.possessionTimeline}`) : tf("anyTime")}
        </Row>
        <Row label={tf("source")}>
          {t(`sources.${l.source}`)}
          {l.subSource ? <span className="text-ink-muted"> · {l.subSource}</span> : null}
        </Row>
        <Row label={td("projects")}>
          {d.projects.length ? (
            <span className="flex flex-wrap gap-1.5">
              {d.projects.map((p) => (
                <Link
                  key={p.id}
                  href={`/inventory/projects/${p.id}`}
                  className="bg-brand-50 text-brand-800 hover:bg-brand-100 tap-area rounded-full px-2.5 py-0.5 text-[13px]"
                >
                  {p.name}
                </Link>
              ))}
            </span>
          ) : (
            <span className="text-ink-muted">{td("noProjects")}</span>
          )}
        </Row>
        <Row label={tf("tags")}>
          {l.tags.length ? (
            <span className="flex flex-wrap gap-1.5">
              {l.tags.map((tag) => (
                <Link
                  key={tag}
                  href={`/leads?tag=${encodeURIComponent(tag)}&view=all`}
                  className="bg-brand-50 text-brand-800 hover:bg-brand-100 tap-area rounded-full px-2.5 py-0.5 text-[13px]"
                >
                  #{tag}
                </Link>
              ))}
            </span>
          ) : (
            notSet
          )}
        </Row>
        {l.lostReasonCode || l.lostReason ? (
          <Row label={td("lostReason")}>
            {[l.lostReasonCode ? tw(`reasons.${l.lostReasonCode}`) : null, l.lostReason]
              .filter(Boolean)
              .join(" · ")}
          </Row>
        ) : null}
      </dl>
    </Card>
  );
}

// ---- Contact ------------------------------------------------------------------------------------------

export function ContactPanel({ d }: { d: LeadDetail }) {
  const t = useTranslations("leads");
  const td = useTranslations("leads.detail");
  const tf = useTranslations("leads.form");
  const tc = useTranslations("common");
  const tdr = useTranslations("dataRequests");
  const c = d.contact;
  const [open, setOpen] = useState(false);
  const [clear, setClear] = useState<("altPhone" | "email" | "pan" | "aadhaarLast4")[]>([]);
  const { run, pending, error, fieldErr } = useRun();
  const notSet = <span className="text-ink-muted">{td("notSet")}</span>;
  const clearBox = (k: "altPhone" | "email" | "pan" | "aadhaarLast4", label: string) => (
    <label className="text-ink-muted mt-1 flex items-center gap-2 text-[12px]">
      <input
        type="checkbox"
        className="accent-brand-900 size-4"
        checked={clear.includes(k)}
        onChange={(e) => setClear((v) => (e.target.checked ? [...v, k] : v.filter((x) => x !== k)))}
      />
      {td("clearField", { field: label })}
    </label>
  );

  return (
    <Card className="p-5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{td("contact")}</h2>
        {d.can.update && !c.anonymized ? (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button size="sm" variant="secondary">
                {tc("edit")}
              </Button>
            </DialogTrigger>
            <DialogContent
              title={td("editContact")}
              description={td("keepBlank")}
              closeLabel={tc("close")}
              className="max-h-[90vh] max-w-2xl overflow-y-auto"
            >
              <form
                className="grid gap-4 sm:grid-cols-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  const s = (k: string) => {
                    const v = f.get(k);
                    return typeof v === "string" && v.trim() ? v.trim() : null;
                  };
                  run(
                    () =>
                      updateContactAction({
                        contactId: c.id,
                        name: s("name") ?? "",
                        phone: s("phone"),
                        altPhone: s("altPhone"),
                        email: s("email"),
                        pan: s("pan"),
                        aadhaarLast4: s("aadhaarLast4"),
                        language: (s("language") as (typeof LANGUAGES)[number] | null) ?? null,
                        city: s("city"),
                        clear,
                      }),
                    () => setOpen(false),
                  );
                }}
              >
                {error ? (
                  <Alert tone="error" className="sm:col-span-2">
                    {error}
                  </Alert>
                ) : null}
                <Field
                  label={tf("name")}
                  htmlFor="c-name"
                  error={fieldErr("name")}
                  className="sm:col-span-2"
                >
                  <Input id="c-name" name="name" defaultValue={c.name} maxLength={120} />
                </Field>
                <Field
                  label={tf("phone")}
                  htmlFor="c-phone"
                  error={fieldErr("phone")}
                  hint={c.phone?.display}
                >
                  <Input id="c-phone" name="phone" type="tel" autoComplete="off" maxLength={20} />
                </Field>
                <Field
                  label={tf("altPhone")}
                  htmlFor="c-alt"
                  error={fieldErr("altPhone")}
                  hint={c.altPhone?.display}
                >
                  <Input id="c-alt" name="altPhone" type="tel" autoComplete="off" maxLength={20} />
                  {c.altPhone ? clearBox("altPhone", tf("altPhone")) : null}
                </Field>
                <Field
                  label={tf("email")}
                  htmlFor="c-email"
                  error={fieldErr("email")}
                  hint={c.email?.display}
                >
                  <Input
                    id="c-email"
                    name="email"
                    type="email"
                    autoComplete="off"
                    maxLength={200}
                  />
                  {c.email ? clearBox("email", tf("email")) : null}
                </Field>
                <Field
                  label={tf("pan")}
                  htmlFor="c-pan"
                  error={fieldErr("pan")}
                  hint={c.panMasked ?? undefined}
                >
                  <Input
                    id="c-pan"
                    name="pan"
                    autoComplete="off"
                    maxLength={10}
                    className="uppercase"
                  />
                  {c.panMasked ? clearBox("pan", tf("pan")) : null}
                </Field>
                <Field
                  label={tf("aadhaarLast4")}
                  htmlFor="c-aadhaar"
                  error={fieldErr("aadhaarLast4")}
                  hint={tf("aadhaarHint")}
                >
                  <Input
                    id="c-aadhaar"
                    name="aadhaarLast4"
                    inputMode="numeric"
                    maxLength={4}
                    defaultValue={c.aadhaarLast4 ?? ""}
                  />
                </Field>
                <Field label={tf("language")} htmlFor="c-lang">
                  <Select id="c-lang" name="language" defaultValue={c.language ?? ""}>
                    <option value="">—</option>
                    {LANGUAGES.map((l) => (
                      <option key={l} value={l}>
                        {t(`languages.${l}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={tf("city")} htmlFor="c-city">
                  <Input id="c-city" name="city" defaultValue={c.city ?? ""} maxLength={60} />
                </Field>
                <div className="flex justify-end sm:col-span-2">
                  <Button type="submit" loading={pending} disabled={pending}>
                    {tc("save")}
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
        ) : null}
      </div>
      <dl className="divide-line divide-y">
        <Row label={tf("phone")}>
          {c.phone ? <span className="tabular-nums">{c.phone.display}</span> : notSet}
        </Row>
        {c.altPhone ? (
          <Row label={tf("altPhone")}>
            <span className="tabular-nums">{c.altPhone.display}</span>
          </Row>
        ) : null}
        <Row label={tf("email")}>{c.email?.display ?? notSet}</Row>
        <Row label={tf("language")}>
          {c.language ? t(`languages.${c.language as "en"}`) : notSet}
        </Row>
        <Row label={tf("city")}>{c.city ?? notSet}</Row>
        <Row label={tf("pan")}>{c.panMasked ?? notSet}</Row>
        {c.aadhaarLast4 ? <Row label={tf("aadhaarLast4")}>XXXX XXXX {c.aadhaarLast4}</Row> : null}
      </dl>
      {d.can.privacy && !c.anonymized ? (
        <Link
          href={`/settings/privacy?lead=${d.lead.id}`}
          className="text-ink-muted hover:text-brand-900 focus-visible:ring-brand-600 mt-3 inline-flex min-h-10 items-center gap-1.5 rounded text-[13px] focus-visible:ring-2 focus-visible:outline-none"
        >
          <ShieldCheck className="size-4" aria-hidden /> {tdr("fromLeadLink")}
        </Link>
      ) : null}
    </Card>
  );
}

// ---- Consent ------------------------------------------------------------------------------------------

export function ConsentPanel({ d }: { d: LeadDetail }) {
  const t = useTranslations("leads");
  const td = useTranslations("leads.detail");
  const tf = useTranslations("leads.form");
  const tc = useTranslations("common");
  const { run, pending, error, fieldErr } = useRun();
  const [open, setOpen] = useState(false);
  const [purposes, setPurposes] = useState<ConsentPurpose[]>(["servicing"]);
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{td("consents")}</h2>
        {d.can.update ? (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button size="sm" variant="secondary">
                {td("addConsent")}
              </Button>
            </DialogTrigger>
            <DialogContent title={td("addConsent")} closeLabel={tc("close")}>
              <form
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  run(
                    () =>
                      addConsentAction({
                        contactId: d.contact.id,
                        source: String(f.get("source")) as (typeof CONSENT_SOURCES)[number],
                        purposes,
                        confirmed: (f.get("confirm") === "on") as true,
                      }),
                    () => setOpen(false),
                  );
                }}
              >
                {error ? <Alert tone="error">{error}</Alert> : null}
                <Field label={tf("consentSource")} htmlFor="cs-source">
                  <Select id="cs-source" name="source" defaultValue="call">
                    {CONSENT_SOURCES.filter((s) => s !== "import").map((s) => (
                      <option key={s} value={s}>
                        {t(`consentSources.${s}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <ToggleGroup
                  name="purposes"
                  label={tf("consentPurposes")}
                  options={CONSENT_PURPOSES}
                  value={purposes}
                  onChange={setPurposes}
                  render={(p) => t(`consentPurposes.${p}`)}
                />
                <label className="flex items-start gap-3 text-[14px]">
                  <input
                    type="checkbox"
                    name="confirm"
                    className="accent-brand-900 mt-0.5 size-5"
                  />
                  {tf("consentConfirm")}
                </label>
                {fieldErr("confirmed") ? (
                  <p className="text-[12px] text-rose-700" role="alert">
                    {tf("consentConfirm")}
                  </p>
                ) : null}
                <div className="flex justify-end">
                  <Button type="submit" loading={pending} disabled={pending}>
                    {tc("save")}
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
        ) : null}
      </div>
      {d.consents.length === 0 ? (
        <Alert tone="info">{td("noConsents")}</Alert>
      ) : (
        <ul className="space-y-2">
          {d.consents.map((c) => (
            <li
              key={c.id}
              className="glass-inset flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[14px]"
            >
              <div>
                <p
                  className={c.withdrawnAt ? "text-ink-muted line-through" : "text-ink font-medium"}
                >
                  {t(`consentPurposes.${c.purpose}`)}
                </p>
                <p className="text-ink-muted text-[12px]">
                  {c.withdrawnAt
                    ? td("withdrawn", { date: formatDate(c.withdrawnAt) })
                    : td("granted", {
                        source: t(`consentSources.${c.source}`),
                        date: formatDate(c.grantedAt),
                      })}
                </p>
              </div>
              {!c.withdrawnAt && d.can.update ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => run(() => withdrawConsentAction({ consentId: c.id }))}
                >
                  {td("withdraw")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---- Duplicates -----------------------------------------------------------------------------------------

export function DuplicatesPanel({ d }: { d: LeadDetail }) {
  const t = useTranslations("leads");
  const td = useTranslations("leads.detail");
  const { run, pending, error } = useRun();
  const router = useRouter();
  const list = [
    ...d.duplicates.visible
      .filter((m) => m.leadId)
      .map((m) => ({
        leadId: m.leadId!,
        name: m.name,
        sub: [m.stageName, m.ownerName ?? t("unassigned")].filter(Boolean).join(" · "),
      })),
    ...d.duplicates.otherLeads.map((o) => ({
      leadId: o.id,
      name: d.contact.name,
      sub: `${o.stageName} · ${formatDate(o.createdAt)}`,
    })),
  ];
  return (
    <Card className="p-5">
      <h2 className="text-brand-900 mb-3 text-xl font-semibold tracking-tight">
        {td("duplicates")}
      </h2>
      {error ? (
        <Alert tone="error" className="mb-3">
          {error}
        </Alert>
      ) : null}
      {list.length === 0 ? (
        <p className="text-ink-muted text-[14px]">{td("noDuplicates")}</p>
      ) : (
        <ul className="space-y-2">
          {list.map((m) => (
            <li
              key={m.leadId}
              className="glass-inset flex flex-wrap items-center justify-between gap-2 rounded-xl p-3"
            >
              <div>
                <Link
                  href={`/leads/${m.leadId}`}
                  className="tap-area text-brand-900 font-medium hover:underline"
                >
                  {m.name}
                </Link>
                <p className="text-ink-muted text-[12px]">{m.sub}</p>
              </div>
              {d.can.merge ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={pending}
                  onClick={() =>
                    confirm(td("mergeConfirm", { name: m.name })) &&
                    run(
                      () => mergeLeadsAction({ survivorId: d.lead.id, mergedId: m.leadId }),
                      () => router.refresh(),
                    )
                  }
                >
                  {td("mergeInto")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {d.duplicates.hidden ? (
        <p className="text-ink-muted mt-2 text-[12px]">
          {t("form.duplicateHidden", { count: d.duplicates.hidden })}
        </p>
      ) : null}
    </Card>
  );
}

// ---- Timeline ---------------------------------------------------------------------------------------------

/** Plain-language line for one history entry (the lead page and the list's quick panel share it). */
export function useActivityLabel() {
  const ta = useTranslations("leads.activity");
  const tRoom = useTranslations("possession.rooms");
  const tr = useTranslations("leads.routedBy");
  const tv = useTranslations("visits");
  const tc = useTranslations("followups.call");
  return (kind: string, data: Record<string, unknown>) => {
    const str = (k: string) => (typeof data[k] === "string" ? (data[k] as string) : "—");
    switch (kind) {
      case "created":
        return ta("created", { stage: str("stage") });
      case "stage_changed":
        return ta("stage_changed", { from: str("from"), to: str("to") });
      case "imported":
        return ta("imported", { row: typeof data.rowNumber === "number" ? data.rowNumber : 0 });
      case "inbound":
      case "re_enquiry": {
        const routed = typeof data.routedBy === "string" ? data.routedBy : null;
        const text = ta(kind, { source: str("sourceName") });
        return routed && ["sticky", "rule", "fallback", "none"].includes(routed)
          ? `${text} · ${tr(routed as "sticky")}`
          : text;
      }
      case "task_added":
      case "task_done":
        return ta(kind, { title: str("title") });
      case "visit_scheduled":
        return ta("visit_scheduled", {
          when: typeof data.at === "string" ? formatDateTime(data.at) : "—",
        });
      case "visit_updated": {
        const status = str("status");
        return ta("visit_updated", {
          status: (VISIT_STATUSES as readonly string[]).includes(status)
            ? tv(`status.${status as VisitStatus}`).toLowerCase()
            : status,
        });
      }
      case "call": {
        const o = str("outcome");
        return ta("call", {
          outcome: (CALL_OUTCOMES as readonly string[]).includes(o)
            ? tc(`outcomes.${o as CallOutcome}`)
            : o,
        });
      }
      case "whatsapp_in":
        return ta("whatsapp_in");
      case "whatsapp":
        if (data.reply === true) return ta("whatsappReply");
        return str("campaign")
          ? ta("whatsappCampaign", { template: str("template"), campaign: str("campaign") })
          : ta("whatsapp", { template: str("template") });
      case "campaign":
        return ta("campaign", { campaign: str("campaign") });
      case "quote":
        return str("sent") === "email"
          ? ta("quoteEmailed", { number: str("number") })
          : ta("quote", { number: str("number"), unit: str("unit") });
      case "shared":
        return ta("shared", { count: typeof data.count === "number" ? data.count : 0 });
      case "lease": {
        const event = str("event");
        return ta(
          event === "renewed"
            ? "leaseRenewed"
            : event === "ended"
              ? "leaseEnded"
              : event === "cancelled"
                ? "leaseCancelled"
                : "leaseSigned",
          { unit: str("unit"), date: str("endOn") ? formatDate(str("endOn")) : "" },
        );
      }
      case "referral":
        return ta(str("via") === "staff" ? "referralStaff" : "referral", {
          name: str("referrer"),
          code: str("code"),
        });
      case "eoi": {
        const v = { queue: str("queue"), project: str("project") };
        return str("event") === "converted"
          ? ta("eoiConverted", { ...v, unit: str("unit") })
          : str("event") === "refunded"
            ? ta("eoiRefunded", v)
            : ta("eoiRecorded", v);
      }
      case "demand": {
        const amount = /^\d+$/.test(str("amountPaise"))
          ? formatINR(BigInt(str("amountPaise")))
          : "";
        return ta("demandRaised", {
          label: str("label"),
          amount,
          stage: str("stage"),
          date: str("dueOn") === "—" ? "" : formatDate(str("dueOn")),
        });
      }
      case "resale": {
        const v = {
          unit: str("unit"),
          amount: /^\d+$/.test(str("amountPaise")) ? formatINR(BigInt(str("amountPaise"))) : "",
        };
        const key = {
          offer_made: "resaleOffer",
          countered: "resaleCounter",
          accepted: "resaleAccepted",
          declined: "resaleDeclined",
          withdrawn: "resaleWithdrawn",
          sold_to_other: "resaleSoldOther",
          deal_started: "resaleDeal",
          agreement: "resaleAgreement",
          registered: "resaleRegistered",
          cancelled: "resaleCancelled",
        } as const;
        const e = str("event");
        return ta(e in key ? key[e as keyof typeof key] : "resaleOffer", v);
      }
      case "possession": {
        const event = str("event");
        const room = (SNAG_ROOMS as readonly string[]).includes(str("room"))
          ? tRoom(str("room") as SnagRoom)
          : "";
        return event === "handed_over"
          ? ta("possessionHandedOver", { date: str("on") === "—" ? "" : formatDate(str("on")) })
          : event === "snag_reported"
            ? ta("possessionSnagReported", { room })
            : ta("possessionSnagFixed", { room });
      }
      case "updated":
      case "reassigned":
      case "note_added":
      case "attachment_added":
      case "attachment_removed":
      case "merged":
      case "contact_updated":
        return ta(kind);
      default:
        return kind;
    }
  };
}

export function Timeline({ d }: { d: LeadDetail }) {
  const td = useTranslations("leads.detail");
  const { run, pending, error } = useRun();
  const [body, setBody] = useState("");
  const label = useActivityLabel();
  return (
    <div className="space-y-4">
      {d.can.update ? (
        <Card className="p-4">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!body.trim()) return;
              run(
                () => addNoteAction({ leadId: d.lead.id, body }),
                () => setBody(""),
              );
            }}
          >
            {error ? <Alert tone="error">{error}</Alert> : null}
            <label htmlFor="note-body" className="sr-only">
              {td("addNote")}
            </label>
            <Textarea
              id="note-body"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={td("notePlaceholder")}
              maxLength={4000}
              rows={3}
            />
            <div className="flex justify-end">
              <Button type="submit" loading={pending} disabled={pending || !body.trim()}>
                {td("addNote")}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}
      {d.looseNotes.map((n) => (
        <Card key={n.id} className="p-4">
          <p className="text-ink text-[15px] whitespace-pre-wrap">{n.body}</p>
        </Card>
      ))}
      {d.timeline.length === 0 && d.looseNotes.length === 0 ? (
        <p className="text-ink-muted text-[14px]">{td("timelineEmpty")}</p>
      ) : (
        <ol className="border-brand-100 relative space-y-4 border-l-2 pl-5">
          {d.timeline.map((a) => (
            <li key={a.id} className="relative">
              <span
                className="bg-brand-500 absolute top-1.5 -left-[27px] size-3 rounded-full ring-4 ring-white"
                aria-hidden
              />
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-ink text-[14px] font-medium">{label(a.kind, a.data)}</p>
                <time
                  className="text-ink-muted text-[12px]"
                  dateTime={new Date(a.at).toISOString()}
                >
                  {formatDateTime(a.at)}
                </time>
              </div>
              {a.actorName ? (
                <p className="text-ink-muted flex items-center gap-1.5 text-[12px]">
                  <Avatar name={a.actorName} className="size-5 text-[9px]" /> {a.actorName}
                </p>
              ) : null}
              {a.note ? (
                <div className="glass-inset mt-2 flex items-start justify-between gap-2 rounded-xl p-3">
                  <p className="text-ink text-[15px] whitespace-pre-wrap">{a.note.body}</p>
                  {a.note.mine ? (
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={td("deleteNote")}
                      disabled={pending}
                      onClick={() => a.note && run(() => deleteNoteAction({ noteId: a.note!.id }))}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// ---- Documents and voice notes ---------------------------------------------------------------------------

export function VoiceRecorder({
  onDone,
  disabled,
}: {
  onDone: (b: Blob, seconds: number) => void;
  disabled?: boolean;
}) {
  const td = useTranslations("leads.detail");
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [denied, setDenied] = useState(false);
  const chunks = useRef<Blob[]>([]);
  const started = useRef(0);
  useEffect(() => {
    if (!rec) return;
    const id = setInterval(
      () => setSeconds(Math.round((Date.now() - started.current) / 1000)),
      500,
    );
    return () => clearInterval(id);
  }, [rec]);
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"].find((t) =>
        MediaRecorder.isTypeSupported(t),
      );
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      chunks.current = [];
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const secs = Math.round((Date.now() - started.current) / 1000);
        onDone(new Blob(chunks.current, { type: r.mimeType }), secs);
        setRec(null);
      };
      started.current = Date.now();
      setSeconds(0);
      r.start();
      setRec(r);
      setDenied(false);
    } catch {
      setDenied(true);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      {rec ? (
        <Button variant="danger" onClick={() => rec.stop()}>
          <Square aria-hidden /> {td("stop")}
        </Button>
      ) : (
        <Button variant="secondary" onClick={start} disabled={disabled}>
          <Mic aria-hidden /> {td("record")}
        </Button>
      )}
      {rec ? (
        <span className="text-[13px] text-rose-700" aria-live="polite">
          {td("recording", { seconds })}
        </span>
      ) : null}
      {denied ? <span className="text-ink-muted text-[13px]">{td("micDenied")}</span> : null}
    </div>
  );
}

/** On a lead document: whether the buyer page shows it. */
export function ShareWithBuyerSwitch({
  id,
  name,
  shared,
}: {
  id: string;
  name: string;
  shared: boolean;
}) {
  const t = useTranslations("buyer.docs");
  const { run, pending } = useRun();
  return (
    <label className="text-ink-soft inline-flex h-10 items-center gap-2 text-[12px]">
      <Switch
        checked={shared}
        disabled={pending}
        onCheckedChange={(v) => run(() => shareWithBuyerAction({ attachmentId: id, shared: v }))}
        aria-label={t("shareFor", { name })}
      />
      <span className="hidden sm:inline">{t("share")}</span>
    </label>
  );
}

export function DocumentsPanel({ d, storage }: { d: LeadDetail; storage: boolean }) {
  const td = useTranslations("leads.detail");
  const tb = useTranslations("buyer.docs");
  const { run, pending, error, fieldErr } = useRun();
  const fileRef = useRef<HTMLInputElement>(null);
  if (!storage) return <Alert tone="info">{td("storageOff")}</Alert>;
  const docs = d.files.filter((f) => f.kind === "document");
  const voice = d.files.filter((f) => f.kind === "voice_note");
  const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;
  const remove = (id: string, name: string) =>
    d.can.update ? (
      <Button
        size="icon"
        variant="ghost"
        aria-label={td("removeFile", { name })}
        disabled={pending}
        onClick={() =>
          confirm(td("removeConfirm")) && run(() => removeAttachmentAction({ attachmentId: id }))
        }
      >
        <Trash2 aria-hidden />
      </Button>
    ) : null;
  return (
    <div className="space-y-4">
      {error || fieldErr("file") ? <Alert tone="error">{fieldErr("file") ?? error}</Alert> : null}
      <Card className="p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{td("documents")}</h2>
          {d.can.update ? (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                className="sr-only"
                aria-label={td("upload")}
                data-testid="doc-input"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file)
                    run(() =>
                      uploadAttachmentAction({ leadId: d.lead.id, kind: "document", file }),
                    );
                }}
              />
              <Button
                variant="secondary"
                loading={pending}
                onClick={() => fileRef.current?.click()}
              >
                <Upload aria-hidden /> {td("upload")}
              </Button>
            </>
          ) : null}
        </div>
        <p className="text-ink-muted mb-3 text-[12px]">
          {td("uploadHint")}
          {d.can.update && d.bookings.length ? ` ${tb("sharedHint")}` : ""}
        </p>
        {docs.length === 0 ? (
          <p className="text-ink-muted text-[14px]">{td("noFiles")}</p>
        ) : (
          <ul className="divide-line divide-y">
            {docs.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-2 py-2">
                <span className="flex min-w-0 items-center gap-2">
                  <FileText className="text-brand-700 size-5 shrink-0" aria-hidden />
                  <span className="min-w-0">
                    <a
                      href={`/api/files/${f.id}`}
                      target="_blank"
                      rel="noopener"
                      className="text-brand-900 block truncate font-medium hover:underline"
                    >
                      {f.name}
                    </a>
                    <span className="text-ink-muted text-[12px]">
                      {kb(f.sizeBytes)} · {formatDate(f.createdAt)}
                    </span>
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  {d.can.update && d.bookings.length ? (
                    <ShareWithBuyerSwitch id={f.id} name={f.name} shared={f.sharedWithBuyer} />
                  ) : null}
                  <Button asChild size="sm" variant="ghost">
                    <a href={`/api/files/${f.id}?download=1`}>{td("download")}</a>
                  </Button>
                  {remove(f.id, f.name)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card className="p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-brand-900 text-xl font-semibold tracking-tight">
            {td("voiceNotes")}
          </h2>
          {d.can.update ? (
            <VoiceRecorder
              disabled={pending}
              onDone={(blob, secs) => {
                const ext = blob.type.includes("ogg")
                  ? "ogg"
                  : blob.type.includes("mp4")
                    ? "m4a"
                    : "webm";
                const file = new File([blob], `voice-note.${ext}`, { type: blob.type });
                run(() =>
                  uploadAttachmentAction({
                    leadId: d.lead.id,
                    kind: "voice_note",
                    file,
                    durationSec: secs,
                  }),
                );
              }}
            />
          ) : null}
        </div>
        {voice.length === 0 ? (
          <p className="text-ink-muted text-[14px]">{td("noVoice")}</p>
        ) : (
          <ul className="space-y-3">
            {voice.map((f) => (
              <li
                key={f.id}
                className="glass-inset flex flex-wrap items-center justify-between gap-2 rounded-xl p-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-ink-muted mb-1 text-[12px]">
                    {td("voiceNote", { seconds: f.durationSec ?? 0 })} ·{" "}
                    {formatDateTime(f.createdAt)}
                  </p>
                  <audio
                    controls
                    preload="none"
                    src={`/api/files/${f.id}`}
                    className="w-full max-w-md"
                  />
                </div>
                {remove(f.id, td("voiceNote", { seconds: f.durationSec ?? 0 }))}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
