"use client";
import { Mail, MessageCircle, Pencil, Send, Trash2, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { TagInput, ToggleGroup } from "@/components/leads/bits";
import { useRun } from "@/components/crm/use-run";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import {
  EMAIL_FIELDS,
  costPer,
  returnMultiple,
  type CampaignChannel,
  type CampaignStatus,
} from "@/lib/campaign-options";
import { EMPTY_AUDIENCE } from "@/lib/campaign-options";
import type { Audience } from "@/lib/campaigns";
import { cn } from "@/lib/cn";
import { formatINR, formatMonth } from "@/lib/format";
import { LEAD_PURPOSES, LEAD_SOURCES, type LeadSource } from "@/lib/lead-options";
import {
  cancelCampaignAction,
  deleteCampaignAction,
  deleteSpendAction,
  previewCampaignAction,
  saveCampaignAction,
  sendCampaignAction,
  setSpendAction,
  unsubscribeAction,
} from "@/server/actions/campaigns";
import type { ActionResult } from "@/server/ops/errors";
import type { AdRoiData, CampaignsPageData } from "@/server/queries/campaigns";

const STATUS_TONE: Record<CampaignStatus, ChipTone> = {
  draft: "neutral",
  scheduled: "amber",
  sending: "sky",
  sent: "emerald",
  cancelled: "rose",
};

export function CampaignStatusChip({ status }: { status: CampaignStatus }) {
  const t = useTranslations("campaigns.status");
  return <StatusChip tone={STATUS_TONE[status]}>{t(status)}</StatusChip>;
}

/** The channel as a quiet label (WhatsApp green is kept for WhatsApp actions only). */
export function ChannelLabel({ channel }: { channel: CampaignChannel }) {
  const t = useTranslations("campaigns.channel");
  const Icon = channel === "whatsapp" ? MessageCircle : Mail;
  return (
    <span className="text-ink-soft inline-flex items-center gap-1.5 text-[13px]">
      <Icon className="size-4" aria-hidden /> {t(channel)}
    </span>
  );
}

function useAction() {
  const te = useTranslations("errors");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const message = (r: Extract<ActionResult<unknown>, { ok: false }>) =>
    r.error.code === "validation" && r.error.message ? r.error.message : te(r.error.code);
  return { pending, start, error, setError, message };
}

// ---- Editor -------------------------------------------------------------------------------------

type Options = Pick<CampaignsPageData, "templates" | "stages" | "members">;
export type CampaignDraft = {
  id: string;
  name: string;
  channel: CampaignChannel;
  audience: Audience;
  templateId: string | null;
  templateCustom: string[];
  emailSubject: string | null;
  emailBody: string | null;
};

type Preview = {
  people: number;
  reachable: number;
  noConsent: number;
  noContact: number;
  sample: string[];
  tooMany: boolean;
};

const IDLE_CHOICES = [7, 14, 30, 60, 90] as const;
const BHK_CHOICES = [1, 2, 3, 4, 5] as const;

export function CampaignEditor({
  options,
  initial,
  today,
}: {
  options: Options;
  initial: CampaignDraft | null;
  today: string;
}) {
  const t = useTranslations("campaigns");
  const tl = useTranslations("leads");
  const router = useRouter();
  const { pending, start, error, setError, message } = useAction();
  const [id, setId] = useState(initial?.id ?? null);
  const [name, setName] = useState(initial?.name ?? "");
  const [channel, setChannel] = useState<CampaignChannel>(initial?.channel ?? "whatsapp");
  const [a, setA] = useState<Audience>(initial?.audience ?? EMPTY_AUDIENCE);
  const [templateId, setTemplateId] = useState(initial?.templateId ?? "");
  const [custom, setCustom] = useState<string[]>(initial?.templateCustom ?? []);
  const [subject, setSubject] = useState(initial?.emailSubject ?? "");
  const [body, setBody] = useState(initial?.emailBody ?? "");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [counting, setCounting] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const seq = useRef(0);

  const tpl = options.templates.find((x) => x.id === templateId) ?? null;
  const customSlots = tpl
    ? tpl.variables.flatMap((v, i) => (v.field === "custom" ? [i + 1] : []))
    : [];
  const set = <K extends keyof Audience>(k: K, v: Audience[K]) => setA((p) => ({ ...p, [k]: v }));
  const audienceKey = JSON.stringify(a);

  useEffect(() => {
    const n = ++seq.current;
    const timer = setTimeout(async () => {
      setCounting(true);
      // The server checks the audience; a bad one comes back as an error and shows no count.
      const r = await previewCampaignAction({
        channel,
        audience: JSON.parse(audienceKey) as Audience,
      });
      if (n !== seq.current) return;
      setCounting(false);
      setPreview(r.ok ? r.data : null);
    }, 350);
    return () => clearTimeout(timer);
  }, [channel, audienceKey]);

  const payload = () => ({
    campaignId: id,
    name,
    channel,
    audience: a,
    templateId: channel === "whatsapp" ? templateId || null : null,
    templateCustom: channel === "whatsapp" ? custom.slice(0, customSlots.length) : [],
    emailSubject: channel === "email" ? subject : null,
    emailBody: channel === "email" ? body : null,
  });

  const save = async (): Promise<string | null> => {
    const r = await saveCampaignAction(payload());
    if (!r.ok) {
      setError(message(r));
      return null;
    }
    setError(null);
    setId(r.data.id);
    return r.data.id;
  };

  const onSave = () =>
    start(async () => {
      const saved = await save();
      if (!saved) return;
      setNotice(t("editor.saved"));
      if (!id) router.replace(`/campaigns/${saved}`);
    });

  const onSend = (sendOn: string | null) =>
    start(async () => {
      const saved = await save();
      if (!saved) return;
      const r = await sendCampaignAction({ campaignId: saved, sendOn });
      if (!r.ok) {
        setError(message(r));
        return;
      }
      setSending(false);
      router.push(`/campaigns/${saved}`);
      router.refresh();
    });

  const onDelete = () =>
    start(async () => {
      if (!id || !window.confirm(t("editor.deleteConfirm"))) return;
      const r = await deleteCampaignAction({ campaignId: id });
      if (!r.ok) {
        setError(message(r));
        return;
      }
      router.push("/campaigns");
      router.refresh();
    });

  const stages = options.stages.filter((s) => a.view === "all" || s.category === a.view);

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="space-y-5">
        {error ? <Alert tone="error">{error}</Alert> : null}
        {notice && !error ? <Alert tone="success">{notice}</Alert> : null}
        <Card>
          <CardBody className="space-y-4">
            <Field label={t("editor.name")} htmlFor="cp-name" hint={t("editor.nameHint")}>
              <Input
                id="cp-name"
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </Field>
            <fieldset>
              <legend className="text-ink-soft mb-1.5 text-[13px] font-medium">
                {t("editor.channel")}
              </legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {(["whatsapp", "email"] as const).map((c) => (
                  <label
                    key={c}
                    className={cn(
                      "focus-within:ring-brand-600 flex min-h-14 cursor-pointer items-start gap-3 rounded-xl border p-3 focus-within:ring-2",
                      channel === c
                        ? "border-brand-900 bg-brand-50"
                        : "border-line hover:border-brand-200 bg-white",
                    )}
                  >
                    <input
                      type="radio"
                      name="cp-channel"
                      value={c}
                      checked={channel === c}
                      onChange={() => setChannel(c)}
                      className="accent-brand-900 mt-1"
                    />
                    <span>
                      <span className="text-ink block text-[14px] font-medium">
                        {t(`channel.${c}`)}
                      </span>
                      <span className="text-ink-muted block text-[12px]">
                        {t(c === "whatsapp" ? "editor.whatsappHint" : "editor.emailHint")}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="space-y-4">
            <div>
              <h2 className="text-brand-900 text-xl font-semibold tracking-tight">
                {t("editor.who")}
              </h2>
              <p className="text-ink-muted mt-1 text-[13px]">{t("editor.whoHint")}</p>
            </div>
            <Field label={t("editor.view")} htmlFor="cp-view">
              <Select
                id="cp-view"
                value={a.view}
                onChange={(e) =>
                  setA((p) => ({ ...p, view: e.target.value as Audience["view"], stageIds: [] }))
                }
              >
                {(["open", "won", "lost", "all"] as const).map((v) => (
                  <option key={v} value={v}>
                    {t(`editor.views.${v}`)}
                  </option>
                ))}
              </Select>
            </Field>
            {stages.length ? (
              <div>
                <p className="text-ink-soft mb-1.5 text-[13px] font-medium">{t("editor.stages")}</p>
                <ToggleGroup
                  name="cp-stages"
                  label={t("editor.stages")}
                  options={stages.map((s) => s.id)}
                  value={a.stageIds}
                  onChange={(v) => set("stageIds", v)}
                  render={(v) => stages.find((s) => s.id === v)?.name ?? ""}
                />
              </div>
            ) : null}
            <div>
              <p className="text-ink-soft mb-1.5 text-[13px] font-medium">{t("editor.sources")}</p>
              <ToggleGroup
                name="cp-sources"
                label={t("editor.sources")}
                options={LEAD_SOURCES}
                value={a.sources}
                onChange={(v) => set("sources", v)}
                render={(v) => tl(`sources.${v}`)}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="text-ink-soft mb-1.5 text-[13px] font-medium">
                  {t("editor.purposes")}
                </p>
                <ToggleGroup
                  name="cp-purposes"
                  label={t("editor.purposes")}
                  options={LEAD_PURPOSES}
                  value={a.purposes}
                  onChange={(v) => set("purposes", v)}
                  render={(v) => tl(`purposes.${v}`)}
                />
              </div>
              <div>
                <p className="text-ink-soft mb-1.5 text-[13px] font-medium">{t("editor.bhk")}</p>
                <ToggleGroup
                  name="cp-bhk"
                  label={t("editor.bhk")}
                  options={BHK_CHOICES}
                  value={a.bhk}
                  onChange={(v) => set("bhk", v)}
                  render={(v) => String(v)}
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label={t("editor.localities")}
                htmlFor="cp-loc"
                hint={t("editor.localitiesHint")}
              >
                <TagInput
                  id="cp-loc"
                  value={a.localities}
                  onChange={(v) => set("localities", v)}
                  max={20}
                />
              </Field>
              <Field label={t("editor.tags")} htmlFor="cp-tags">
                <TagInput
                  id="cp-tags"
                  value={a.tags}
                  onChange={(v) => set("tags", v)}
                  max={20}
                  lowercase
                />
              </Field>
            </div>
            {options.members.length ? (
              <div>
                <p className="text-ink-soft mb-1.5 text-[13px] font-medium">{t("editor.owners")}</p>
                <ToggleGroup
                  name="cp-owners"
                  label={t("editor.owners")}
                  options={options.members.map((m) => m.userId)}
                  value={a.ownerIds}
                  onChange={(v) => set("ownerIds", v)}
                  render={(v) => options.members.find((m) => m.userId === v)?.name ?? ""}
                />
              </div>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={t("editor.createdFrom")} htmlFor="cp-from">
                <Input
                  id="cp-from"
                  type="date"
                  max={today}
                  value={a.createdFrom ?? ""}
                  onChange={(e) => set("createdFrom", e.target.value || null)}
                />
              </Field>
              <Field label={t("editor.createdTo")} htmlFor="cp-to">
                <Input
                  id="cp-to"
                  type="date"
                  max={today}
                  value={a.createdTo ?? ""}
                  onChange={(e) => set("createdTo", e.target.value || null)}
                />
              </Field>
              <Field label={t("editor.idle")} htmlFor="cp-idle">
                <Select
                  id="cp-idle"
                  value={a.idleDays ?? ""}
                  onChange={(e) => set("idleDays", e.target.value ? Number(e.target.value) : null)}
                >
                  <option value="">{t("editor.idleAny")}</option>
                  {IDLE_CHOICES.map((n) => (
                    <option key={n} value={n}>
                      {t("editor.idleDays", { n })}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="space-y-4">
            <h2 className="text-brand-900 text-xl font-semibold tracking-tight">
              {t("editor.message")}
            </h2>
            {channel === "whatsapp" ? (
              options.templates.length ? (
                <>
                  <Field label={t("editor.template")} htmlFor="cp-tpl">
                    <Select
                      id="cp-tpl"
                      value={templateId}
                      onChange={(e) => {
                        setTemplateId(e.target.value);
                        setCustom([]);
                      }}
                    >
                      <option value="">{t("editor.pickTemplate")}</option>
                      {options.templates.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {tpl ? (
                    <div>
                      <p className="text-ink-soft mb-1.5 text-[13px] font-medium">
                        {t("editor.preview")}
                      </p>
                      <p className="glass-inset text-ink rounded-xl p-3 text-[14px] whitespace-pre-wrap">
                        {tpl.body}
                      </p>
                    </div>
                  ) : null}
                  {customSlots.map((n, i) => (
                    <Field key={n} label={t("editor.customField", { n })} htmlFor={`cp-c${n}`}>
                      <Input
                        id={`cp-c${n}`}
                        maxLength={200}
                        value={custom[i] ?? ""}
                        onChange={(e) => {
                          const next = [...custom];
                          next[i] = e.target.value;
                          setCustom(next);
                        }}
                      />
                    </Field>
                  ))}
                </>
              ) : (
                <Alert>{t("editor.noTemplates")}</Alert>
              )
            ) : (
              <>
                <Field label={t("editor.subject")} htmlFor="cp-subject">
                  <Input
                    id="cp-subject"
                    maxLength={150}
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                  />
                </Field>
                <Field
                  label={t("editor.body")}
                  htmlFor="cp-body"
                  hint={t("editor.bodyHint", {
                    fields: EMAIL_FIELDS.map((f) => `{{${f}}}`).join(", "),
                  })}
                >
                  <Textarea
                    id="cp-body"
                    rows={8}
                    maxLength={4000}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                  />
                </Field>
              </>
            )}
          </CardBody>
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={() => setSending(true)} disabled={pending}>
            <Send aria-hidden /> {t("editor.send")}
          </Button>
          <Button type="button" variant="outline" onClick={onSave} loading={pending}>
            {t("editor.saveDraft")}
          </Button>
          {id ? (
            <Button type="button" variant="ghost" onClick={onDelete} disabled={pending}>
              <Trash2 aria-hidden /> {t("editor.delete")}
            </Button>
          ) : null}
        </div>
      </div>

      <aside className="lg:sticky lg:top-20 lg:self-start">
        <ReachCard preview={preview} counting={counting} channel={channel} />
      </aside>

      {sending ? (
        <SendDialog
          people={preview?.reachable ?? 0}
          today={today}
          pending={pending}
          error={error}
          onSend={onSend}
          onOpenChange={(o) => setSending(o)}
        />
      ) : null}
    </div>
  );
}

export function ReachCard({
  preview,
  counting,
  channel,
}: {
  preview: Preview | null;
  counting: boolean;
  channel: CampaignChannel;
}) {
  const t = useTranslations("campaigns.count");
  return (
    <Card data-testid="campaign-reach">
      <CardBody className="space-y-3" aria-live="polite">
        <p className="text-ink-muted flex items-center gap-2 text-[13px] font-medium">
          <Users className="size-4" aria-hidden /> {t("title")}
        </p>
        {preview ? (
          <>
            <p className="text-brand-900 text-kpi font-semibold tracking-tight">
              {t("reachable", { n: preview.reachable })}
            </p>
            <ul className="text-ink-soft space-y-1 text-[13px]">
              <li>{t("picked", { n: preview.people })}</li>
              {preview.noConsent ? <li>{t("noConsent", { n: preview.noConsent })}</li> : null}
              {preview.noContact ? (
                <li>
                  {t(channel === "whatsapp" ? "noPhone" : "noEmail", { n: preview.noContact })}
                </li>
              ) : null}
            </ul>
            {preview.sample.length ? (
              <p className="text-ink-muted text-[12px]">
                {t("sample", { names: preview.sample.join(", ") })}
              </p>
            ) : null}
            {preview.tooMany ? <Alert tone="error">{t("tooMany")}</Alert> : null}
          </>
        ) : (
          <p className="text-ink-muted text-[14px]">{t("working")}</p>
        )}
        {counting && preview ? <p className="text-ink-muted text-[12px]">{t("working")}</p> : null}
        <p className="text-ink-muted border-line border-t pt-3 text-[12px]">{t("consentNote")}</p>
      </CardBody>
    </Card>
  );
}

function SendDialog({
  people,
  today,
  pending,
  error,
  onSend,
  onOpenChange,
}: {
  people: number;
  today: string;
  pending: boolean;
  error: string | null;
  onSend: (sendOn: string | null) => void;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("campaigns.send");
  const [when, setWhen] = useState<"now" | "later">("now");
  const [day, setDay] = useState(today);
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("title")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onSend(when === "now" ? null : day);
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <fieldset className="space-y-2">
            <legend className="sr-only">{t("title")}</legend>
            {(["now", "later"] as const).map((w) => (
              <label
                key={w}
                className={cn(
                  "focus-within:ring-brand-600 flex cursor-pointer items-start gap-3 rounded-xl border p-3 focus-within:ring-2",
                  when === w ? "border-brand-900 bg-brand-50" : "border-line bg-white",
                )}
              >
                <input
                  type="radio"
                  name="cp-when"
                  checked={when === w}
                  onChange={() => setWhen(w)}
                  className="accent-brand-900 mt-1"
                />
                <span>
                  <span className="text-ink block text-[14px] font-medium">{t(w)}</span>
                  <span className="text-ink-muted block text-[12px]">{t(`${w}Hint`)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {when === "later" ? (
            <Field label={t("day")} htmlFor="cp-day">
              <Input
                id="cp-day"
                type="date"
                min={today}
                required
                value={day}
                onChange={(e) => setDay(e.target.value)}
              />
            </Field>
          ) : null}
          <Button type="submit" className="w-full" loading={pending}>
            {when === "now" ? t("confirm", { n: people }) : t("schedule")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function StopCampaignButton({ id }: { id: string }) {
  const t = useTranslations("campaigns.report");
  const { run, pending, error } = useRun();
  return (
    <div className="space-y-2">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button
        type="button"
        variant="outline"
        loading={pending}
        onClick={() => {
          if (window.confirm(t("stopConfirm"))) run(() => cancelCampaignAction({ campaignId: id }));
        }}
      >
        {t("stop")}
      </Button>
    </div>
  );
}

// ---- Ad spend and results ------------------------------------------------------------------------

type SpendRow = AdRoiData["spends"][number];
type Line = AdRoiData["sources"][number];

function money(p: bigint | null, none: string) {
  return p === null ? none : formatINR(p);
}

export function AdsPanel({
  data,
  month,
}: {
  data: AdRoiData;
  /** Default month for a new spend line. */
  month: string;
}) {
  const t = useTranslations("campaigns.ads");
  const tl = useTranslations("leads.sources");
  const { run, pending, error } = useRun();
  const [editing, setEditing] = useState<SpendRow | "new" | null>(null);
  const none = t("none");

  const cells = (l: Line | Line["lines"][number], strong = false) => {
    const ret = returnMultiple(l.brokeragePaise, l.spendPaise);
    return (
      <>
        <TD className={cn("text-right tabular-nums", strong && "font-semibold")}>
          {l.spendPaise > 0n ? formatINR(l.spendPaise) : none}
        </TD>
        <TD className="text-right tabular-nums">{l.leads}</TD>
        <TD className="text-right tabular-nums">{money(costPer(l.spendPaise, l.leads), none)}</TD>
        <TD className="text-right tabular-nums">{l.visited}</TD>
        <TD className="text-right tabular-nums">{money(costPer(l.spendPaise, l.visited), none)}</TD>
        <TD className="text-right tabular-nums">{l.booked}</TD>
        <TD className="text-right tabular-nums">{money(costPer(l.spendPaise, l.booked), none)}</TD>
        <TD className="text-price text-right font-semibold tabular-nums">
          {l.brokeragePaise > 0n ? formatINR(l.brokeragePaise) : none}
        </TD>
        <TD className="text-right tabular-nums">{ret ? t("returnValue", { x: ret }) : none}</TD>
      </>
    );
  };

  return (
    <div className="space-y-6">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Card>
        <CardBody className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-brand-900 text-xl font-semibold tracking-tight">
                {t("roiTitle")}
              </h2>
              <p className="text-ink-muted mt-1 max-w-2xl text-[13px]">{t("roiHint")}</p>
            </div>
          </div>
          {!data.can.roi ? (
            <Alert>{t("roiHidden")}</Alert>
          ) : !data.sources.length ? (
            <p className="glass-inset text-ink-muted rounded-xl p-4 text-[14px]">{t("noLeads")}</p>
          ) : (
            <>
              <div className="hidden lg:block" data-testid="roi-table">
                <Table>
                  <THead>
                    <tr>
                      <TH>{t("col.source")}</TH>
                      <TH className="text-right">{t("col.spend")}</TH>
                      <TH className="text-right">{t("col.leads")}</TH>
                      <TH className="text-right">{t("col.cpl")}</TH>
                      <TH className="text-right">{t("col.visits")}</TH>
                      <TH className="text-right">{t("col.cpv")}</TH>
                      <TH className="text-right">{t("col.bookings")}</TH>
                      <TH className="text-right">{t("col.cpb")}</TH>
                      <TH className="text-right">{t("col.brokerage")}</TH>
                      <TH className="text-right">
                        <abbr title={t("returnHint")} className="no-underline">
                          {t("col.return")}
                        </abbr>
                      </TH>
                    </tr>
                  </THead>
                  <TBody>
                    {data.sources.map((s) => (
                      <SourceRows key={s.source} s={s} label={tl(s.source)} cells={cells} />
                    ))}
                    {data.total ? (
                      <TR className="bg-brand-50/60">
                        <TD className="text-brand-900 font-semibold">{t("total")}</TD>
                        {cells(data.total, true)}
                      </TR>
                    ) : null}
                  </TBody>
                </Table>
              </div>
              <ul className="grid gap-3 lg:hidden">
                {data.sources.map((s) => (
                  <li key={s.source} className="glass-inset rounded-2xl p-4 text-[14px]">
                    <p className="text-ink font-medium">{tl(s.source)}</p>
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
                      <dt className="text-ink-muted">{t("col.spend")}</dt>
                      <dd className="text-right tabular-nums">
                        {s.spendPaise > 0n ? formatINR(s.spendPaise) : none}
                      </dd>
                      <dt className="text-ink-muted">{t("col.leads")}</dt>
                      <dd className="text-right tabular-nums">{s.leads}</dd>
                      <dt className="text-ink-muted">{t("col.cpl")}</dt>
                      <dd className="text-right tabular-nums">
                        {money(costPer(s.spendPaise, s.leads), none)}
                      </dd>
                      <dt className="text-ink-muted">{t("col.bookings")}</dt>
                      <dd className="text-right tabular-nums">{s.booked}</dd>
                      <dt className="text-ink-muted">{t("col.brokerage")}</dt>
                      <dd className="text-price text-right font-semibold tabular-nums">
                        {s.brokeragePaise > 0n ? formatINR(s.brokeragePaise) : none}
                      </dd>
                    </dl>
                  </li>
                ))}
              </ul>
            </>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardBody className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-brand-900 text-xl font-semibold tracking-tight">
                {t("spendTitle")}
              </h2>
              <p className="text-ink-muted mt-1 max-w-2xl text-[13px]">{t("spendHint")}</p>
            </div>
            {data.can.spend ? (
              <Button type="button" onClick={() => setEditing("new")}>
                {t("addSpend")}
              </Button>
            ) : null}
          </div>
          {!data.spends.length ? (
            <p className="glass-inset text-ink-muted rounded-xl p-4 text-[14px]">{t("noSpend")}</p>
          ) : (
            <ul className="divide-line divide-y" data-testid="spend-list">
              {data.spends.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                  data-testid="spend-row"
                >
                  <div className="min-w-0">
                    <p className="text-ink text-[14px] font-medium">
                      {tl(s.source)}
                      {s.label ? <span className="text-ink-soft"> · {s.label}</span> : null}
                    </p>
                    <p className="text-ink-muted text-[12px]">
                      {formatMonth(s.month.slice(0, 7))}
                      {s.note ? ` · ${s.note}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-price mr-2 font-semibold tabular-nums">
                      {formatINR(s.amountPaise)}
                    </span>
                    {data.can.spend ? (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t("editSpendFor", {
                            source: tl(s.source),
                            month: formatMonth(s.month.slice(0, 7)),
                          })}
                          onClick={() => setEditing(s)}
                        >
                          <Pencil aria-hidden />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t("deleteSpendFor", {
                            source: tl(s.source),
                            month: formatMonth(s.month.slice(0, 7)),
                          })}
                          disabled={pending}
                          onClick={() => run(() => deleteSpendAction({ spendId: s.id }))}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
      {editing ? (
        <SpendDialog
          row={editing === "new" ? null : editing}
          month={month}
          onOpenChange={(o) => !o && setEditing(null)}
        />
      ) : null}
    </div>
  );
}

function SourceRows({
  s,
  label,
  cells,
}: {
  s: Line;
  label: string;
  cells: (l: Line | Line["lines"][number], strong?: boolean) => React.ReactNode;
}) {
  return (
    <>
      <TR data-testid="roi-row">
        <TD className="text-ink font-medium">{label}</TD>
        {cells(s, true)}
      </TR>
      {s.lines.map((l) => (
        <TR key={l.label} className="text-[13px]">
          <TD className="text-ink-soft pl-8">{l.label}</TD>
          {cells(l)}
        </TR>
      ))}
    </>
  );
}

function SpendDialog({
  row,
  month,
  onOpenChange,
}: {
  row: SpendRow | null;
  month: string;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useTranslations("campaigns.ads");
  const tl = useTranslations("leads.sources");
  const { run, pending, error, fieldErr } = useRun();
  const [f, setF] = useState({
    month: row ? row.month.slice(0, 7) : month,
    source: (row?.source ?? "social") as LeadSource,
    label: row?.label ?? "",
    amount: row ? (row.amountPaise / 100n).toString() : "",
    note: row?.note ?? "",
  });
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title={t("spendDialog")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => setSpendAction({ ...f, note: f.note || null }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("month")} htmlFor="sp-month" error={fieldErr("month")}>
              <Input
                id="sp-month"
                type="month"
                required
                value={f.month}
                onChange={(e) => setF({ ...f, month: e.target.value })}
              />
            </Field>
            <Field label={t("source")} htmlFor="sp-source">
              <Select
                id="sp-source"
                value={f.source}
                onChange={(e) => setF({ ...f, source: e.target.value as LeadSource })}
              >
                {LEAD_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {tl(s)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label={t("label")} htmlFor="sp-label" hint={t("labelHint")}>
            <Input
              id="sp-label"
              maxLength={60}
              value={f.label}
              onChange={(e) => setF({ ...f, label: e.target.value })}
            />
          </Field>
          <Field label={t("amount")} htmlFor="sp-amount" error={fieldErr("amount")}>
            <Input
              id="sp-amount"
              inputMode="decimal"
              required
              value={f.amount}
              onChange={(e) => setF({ ...f, amount: e.target.value })}
            />
          </Field>
          <Field label={t("note")} htmlFor="sp-note">
            <Input
              id="sp-note"
              maxLength={200}
              value={f.note}
              onChange={(e) => setF({ ...f, note: e.target.value })}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Public stop-emails page ---------------------------------------------------------------------

export function UnsubscribeForm({ token, firm }: { token: string; firm: string }) {
  const t = useTranslations("campaigns.unsubscribe");
  const { run, pending, error } = useRun();
  const [done, setDone] = useState(false);
  if (done) return <Alert tone="success">{t("bodyDone", { firm })}</Alert>;
  return (
    <div className="space-y-4">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <p className="text-[15px]">{t("bodyOpen", { firm })}</p>
      <Button
        type="button"
        loading={pending}
        onClick={() =>
          run(
            () => unsubscribeAction({ token }),
            () => setDone(true),
          )
        }
      >
        {t("confirm")}
      </Button>
    </div>
  );
}
