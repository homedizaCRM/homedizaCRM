"use client";
import { UserRoundCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import type { ChipTone } from "@/components/crm/status-chip";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { createLeadAction, registerLeadAction } from "@/server/actions/leads";
import type { ActionResult } from "@/server/ops/errors";
import type { DuplicateMatch } from "@/server/domain/leads";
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
import { ToggleGroup, TagInput } from "./bits";

type Options = {
  stages: { id: string; name: string; tone: ChipTone; category: string }[];
  members: { userId: string; name: string }[];
  projects: { id: string; name: string; locality: string }[];
  me: { userId: string; name: string };
  can: { reassign: boolean; partner: boolean };
};

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="text-brand-900 mb-4 text-xl font-semibold tracking-tight">{title}</h2>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </Card>
  );
}

export function LeadForm({ options }: { options: Options }) {
  const t = useTranslations("leads");
  const tf = useTranslations("leads.form");
  const te = useTranslations("errors");
  const router = useRouter();
  const partner = options.can.partner;
  const [pending, start] = useTransition();
  const [res, setRes] = useState<ActionResult<unknown> | null>(null);
  const [dupes, setDupes] = useState<{ matches: DuplicateMatch[]; hidden: number } | null>(null);

  const [bhk, setBhk] = useState<number[]>([]);
  const [types, setTypes] = useState<PropertyType[]>([]);
  const [localities, setLocalities] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [purposes, setPurposes] = useState<ConsentPurpose[]>(["servicing"]);

  const err = (key: string) => (res && !res.ok ? res.error.fieldErrors?.[key]?.[0] : undefined);
  const aria = (key: string) =>
    err(key) ? { "aria-invalid": true, "aria-describedby": `${key}-error` } : {};

  const submit = (
    form: HTMLFormElement,
    extra: { existingContactId?: string; allowDuplicate?: boolean },
  ) => {
    const f = new FormData(form);
    const s = (k: string) => {
      const v = f.get(k);
      return typeof v === "string" && v.trim() ? v.trim() : null;
    };
    const input = {
      contact: {
        name: s("name") ?? "",
        phone: s("phone"),
        altPhone: s("altPhone"),
        email: s("email"),
        pan: s("pan"),
        aadhaarLast4: s("aadhaarLast4"),
        language: (s("language") as (typeof LANGUAGES)[number] | null) ?? null,
        city: s("city"),
      },
      lead: {
        source: (s("source") ?? "other") as (typeof LEAD_SOURCES)[number],
        subSource: s("subSource"),
        budgetMin: s("budgetMin"),
        budgetMax: s("budgetMax"),
        purpose: (s("purpose") ?? "buy") as (typeof LEAD_PURPOSES)[number],
        bhk,
        propertyTypes: types,
        localities,
        possessionTimeline: s("possession") as (typeof POSSESSION_TIMELINES)[number] | null,
        tags,
        projectIds,
        stageId: s("stageId"),
        ownerId: s("ownerId"),
        note: s("note"),
      },
      consent: {
        source: (s("consentSource") ?? "walk_in") as (typeof CONSENT_SOURCES)[number],
        purposes,
        confirmed: f.get("consentConfirm") === "on",
      },
      ...extra,
    };
    start(async () => {
      // `confirmed: false` is rejected by the server with a field error, as intended.
      const r = await (partner ? registerLeadAction : createLeadAction)(
        input as Parameters<typeof createLeadAction>[0],
      );
      setRes(r);
      if (!r.ok) {
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      if (r.data.status === "duplicate") {
        setDupes({ matches: r.data.matches, hidden: r.data.hidden });
        return;
      }
      router.push(partner ? "/leads" : `/leads/${r.data.leadId}`);
    });
  };

  const formRef = useRef<HTMLFormElement>(null);

  return (
    <form
      ref={formRef}
      noValidate
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        setDupes(null);
        submit(e.currentTarget, {});
      }}
    >
      {res && !res.ok ? (
        <Alert tone="error">
          {res.error.code === "validation" && res.error.message
            ? res.error.message
            : te(res.error.code)}
        </Alert>
      ) : null}

      {dupes ? (
        <Card className="border-amber-200 p-5" aria-live="polite">
          <div className="flex items-start gap-3">
            <UserRoundCheck className="mt-0.5 size-5 text-amber-700" aria-hidden />
            <div className="flex-1 space-y-3">
              <div>
                <h2 className="text-brand-900 text-[17px] font-semibold">{tf("duplicateTitle")}</h2>
                <p className="text-ink-soft text-[14px]">
                  {tf("duplicateBody", { count: dupes.matches.length + dupes.hidden })}
                </p>
                {dupes.hidden ? (
                  <p className="text-ink-muted text-[13px]">
                    {tf("duplicateHidden", { count: dupes.hidden })}
                  </p>
                ) : null}
              </div>
              <ul className="space-y-2">
                {dupes.matches.map((m) => (
                  <li
                    key={m.contactId}
                    className="glass-inset flex flex-wrap items-center justify-between gap-2 rounded-xl p-3"
                  >
                    <div>
                      <p className="text-ink font-medium">{m.name}</p>
                      {m.stageName ? (
                        <p className="text-ink-muted text-[12px]">
                          {tf("ownedBy", {
                            stage: m.stageName,
                            owner: m.ownerName ?? t("unassigned"),
                          })}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {m.leadId ? (
                        <Button asChild size="sm" variant="secondary">
                          <Link href={`/leads/${m.leadId}`}>{tf("openLead")}</Link>
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        disabled={pending}
                        onClick={() =>
                          formRef.current &&
                          submit(formRef.current, { existingContactId: m.contactId })
                        }
                      >
                        {tf("addToContact", { name: m.name })}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => formRef.current && submit(formRef.current, { allowDuplicate: true })}
              >
                {tf("createAnyway")}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      <Section title={tf("person")}>
        <Field label={tf("name")} htmlFor="name" error={err("contact.name")}>
          <Input
            id="name"
            name="name"
            autoComplete="off"
            required
            maxLength={120}
            {...aria("contact.name")}
          />
        </Field>
        <Field
          label={tf("phone")}
          htmlFor="phone"
          error={err("contact.phone")}
          hint={tf("phoneHint")}
        >
          <Input
            id="phone"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            maxLength={20}
            {...aria("contact.phone")}
          />
        </Field>
        <Field label={tf("altPhone")} htmlFor="altPhone" error={err("contact.altPhone")}>
          <Input
            id="altPhone"
            name="altPhone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            maxLength={20}
          />
        </Field>
        <Field label={tf("email")} htmlFor="email" error={err("contact.email")}>
          <Input id="email" name="email" type="email" autoComplete="off" maxLength={200} />
        </Field>
        <Field label={tf("language")} htmlFor="language">
          <Select id="language" name="language" defaultValue="">
            <option value="">—</option>
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {t(`languages.${l}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={tf("city")} htmlFor="city" error={err("contact.city")}>
          <Input id="city" name="city" defaultValue="Ahmedabad" maxLength={60} />
        </Field>
        {!partner ? (
          <>
            <Field label={tf("pan")} htmlFor="pan" error={err("contact.pan")}>
              <Input id="pan" name="pan" autoComplete="off" maxLength={10} className="uppercase" />
            </Field>
            <Field
              label={tf("aadhaarLast4")}
              htmlFor="aadhaarLast4"
              error={err("contact.aadhaarLast4")}
              hint={tf("aadhaarHint")}
            >
              <Input
                id="aadhaarLast4"
                name="aadhaarLast4"
                inputMode="numeric"
                maxLength={4}
                autoComplete="off"
              />
            </Field>
          </>
        ) : null}
      </Section>

      <Section title={tf("requirement")}>
        {!partner ? (
          <>
            <Field label={tf("source")} htmlFor="source">
              <Select id="source" name="source" defaultValue="walk_in">
                {LEAD_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {t(`sources.${s}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={tf("subSource")} htmlFor="subSource" error={err("lead.subSource")}>
              <Input id="subSource" name="subSource" maxLength={80} />
            </Field>
          </>
        ) : null}
        <Field
          label={tf("budgetMin")}
          htmlFor="budgetMin"
          error={err("lead.budgetMin")}
          hint={tf("budgetHint")}
        >
          <Input
            id="budgetMin"
            name="budgetMin"
            inputMode="decimal"
            maxLength={30}
            {...aria("lead.budgetMin")}
          />
        </Field>
        <Field
          label={tf("budgetMax")}
          htmlFor="budgetMax"
          error={err("lead.budgetMax")}
          hint={tf("budgetHint")}
        >
          <Input
            id="budgetMax"
            name="budgetMax"
            inputMode="decimal"
            maxLength={30}
            {...aria("lead.budgetMax")}
          />
        </Field>
        <Field label={tf("purpose")} htmlFor="purpose">
          <Select id="purpose" name="purpose" defaultValue="buy">
            {LEAD_PURPOSES.map((p) => (
              <option key={p} value={p}>
                {t(`purposes.${p}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={tf("possession")} htmlFor="possession">
          <Select id="possession" name="possession" defaultValue="">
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
          <p className="text-ink-soft mb-1.5 text-[13px] font-medium">{tf("propertyTypes")}</p>
          <ToggleGroup
            name="propertyTypes"
            label={tf("propertyTypes")}
            options={PROPERTY_TYPES}
            value={types}
            onChange={setTypes}
            render={(p) => t(`propertyTypes.${p}`)}
          />
        </div>
        <Field
          label={tf("localities")}
          htmlFor="localities"
          hint={tf("localitiesHint")}
          error={err("lead.localities")}
        >
          <TagInput id="localities" value={localities} onChange={setLocalities} max={10} />
        </Field>
        <Field
          label={tf("tags")}
          htmlFor="tags"
          hint={tf("tagsHint")}
          error={err("lead.tags.0") ?? err("lead.tags")}
        >
          <TagInput id="tags" value={tags} onChange={setTags} lowercase />
        </Field>
        {options.projects.length ? (
          <div className="sm:col-span-2">
            <p className="text-ink-soft mb-1.5 text-[13px] font-medium">{tf("projects")}</p>
            <ToggleGroup
              name="projects"
              label={tf("projects")}
              options={options.projects.map((p) => p.id)}
              value={projectIds}
              onChange={setProjectIds}
              render={(id) => options.projects.find((p) => p.id === id)?.name ?? id}
            />
          </div>
        ) : null}
      </Section>

      {!partner ? (
        <Section title={tf("assignment")}>
          <Field label={tf("stage")} htmlFor="stageId">
            <Select
              id="stageId"
              name="stageId"
              defaultValue={options.stages.find((s) => s.category === "open")?.id}
            >
              {options.stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={tf("owner")} htmlFor="ownerId" error={err("lead.ownerId")}>
            <Select
              id="ownerId"
              name="ownerId"
              defaultValue={options.me.userId}
              disabled={!options.can.reassign}
            >
              <option value={options.me.userId}>{tf("me", { name: options.me.name })}</option>
              {options.members
                .filter((m) => m.userId !== options.me.userId)
                .map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field
            label={tf("note")}
            htmlFor="note"
            className="sm:col-span-2"
            error={err("lead.note")}
          >
            <Textarea id="note" name="note" maxLength={2000} rows={3} />
          </Field>
        </Section>
      ) : null}

      <Section title={tf("consent")}>
        <Field label={tf("consentSource")} htmlFor="consentSource">
          <Select
            id="consentSource"
            name="consentSource"
            defaultValue={partner ? "channel_partner" : "walk_in"}
          >
            {CONSENT_SOURCES.filter((s) => s !== "import").map((s) => (
              <option key={s} value={s}>
                {t(`consentSources.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
        <div>
          <p className="text-ink-soft mb-1.5 text-[13px] font-medium">{tf("consentPurposes")}</p>
          <ToggleGroup
            name="purposes"
            label={tf("consentPurposes")}
            options={CONSENT_PURPOSES}
            value={purposes}
            onChange={setPurposes}
            render={(p) => t(`consentPurposes.${p}`)}
          />
        </div>
        <label className="text-ink flex items-start gap-3 text-[14px] sm:col-span-2">
          <input type="checkbox" name="consentConfirm" className="accent-brand-900 mt-0.5 size-5" />
          <span>{tf("consentConfirm")}</span>
        </label>
        {err("consent.confirmed") || err("consent.purposes") ? (
          <p className="text-[12px] text-rose-700 sm:col-span-2" role="alert">
            {err("consent.confirmed") ?? err("consent.purposes")}
          </p>
        ) : null}
      </Section>

      <div className="flex justify-end gap-2">
        <Button asChild variant="ghost">
          <Link href="/leads">{t("detail.back")}</Link>
        </Button>
        <Button type="submit" size="lg" loading={pending} disabled={pending}>
          {tf("save")}
        </Button>
      </div>
    </form>
  );
}
