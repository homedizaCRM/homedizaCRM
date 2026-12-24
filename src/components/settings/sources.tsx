"use client";
import {
  Copy,
  Globe,
  Mail,
  Megaphone,
  PhoneMissed,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Webhook,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import {
  createSource,
  deleteSource,
  processTestLead,
  retryInbound,
  rotateSourceToken,
  sendTestLead,
  updateSource,
} from "@/server/actions/inbound";
import type { ActionResult } from "@/server/ops/errors";
import type { WebFormConfig } from "@/server/db/schema/inbound";
import {
  INBOUND_CHANNELS,
  LEAD_SOURCES,
  type InboundChannel,
  type InboundStatus,
  type LeadSource,
} from "@/lib/lead-options";

export type SourceRow = {
  id: string;
  channel: InboundChannel;
  name: string;
  leadSource: LeadSource;
  subSource: string | null;
  projectId: string | null;
  projectName: string | null;
  form: WebFormConfig | null;
  active: boolean;
  lastReceivedAt: Date | null;
  metaReady: boolean;
  url: string | null;
  formUrl: string | null;
  verifyToken: string | null;
  googleKey: string | null;
  last30: { total: number; created: number; problems: number };
};

export type LogRow = {
  id: string;
  channel: InboundChannel;
  status: InboundStatus;
  error: string | null;
  receivedAt: Date;
  sourceName: string;
  leadId: string | null;
  leadName: string | null;
};

export const CHANNEL_ICON: Record<InboundChannel, LucideIcon> = {
  web_form: Globe,
  google_ads: Megaphone,
  meta: Megaphone,
  portal_email: Mail,
  missed_call: PhoneMissed,
  webhook: Webhook,
};

export const STATUS_TONE: Record<InboundStatus, ChipTone> = {
  received: "sky",
  created: "emerald",
  re_enquiry: "violet",
  invalid: "amber",
  failed: "rose",
  test: "neutral",
};

function useRunner() {
  const te = useTranslations("errors");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = <T,>(fn: () => Promise<ActionResult<T>>, after?: (d: T) => void | Promise<void>) =>
    start(async () => {
      const r = await fn();
      setError(r.ok ? null : r.error.code === "validation" ? r.error.message : te(r.error.code));
      if (r.ok) await after?.(r.data);
      router.refresh();
    });
  return { pending, error, run };
}

export function CopyField({ id, label, value }: { id: string; label: string; value: string }) {
  const tc = useTranslations("common");
  const [done, setDone] = useState(false);
  return (
    <Field label={label} htmlFor={id}>
      <div className="flex gap-2">
        <Input
          id={id}
          readOnly
          value={value}
          className="font-mono text-[12px]"
          onFocus={(e) => e.target.select()}
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={`${tc("copy")} ${label}`}
          onClick={() => {
            void navigator.clipboard?.writeText(value);
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          }}
        >
          <Copy aria-hidden />
        </Button>
      </div>
      {done ? <p className="text-brand-700 mt-1 text-[12px]">{tc("copied")}</p> : null}
    </Field>
  );
}

function snippet(url: string, title: string) {
  return `<form action="${url}" method="post">
  <h3>${title.replace(/[<>&"]/g, "")}</h3>
  <input name="name" placeholder="Your name" required>
  <input name="phone" type="tel" placeholder="Mobile number" required>
  <input name="email" type="email" placeholder="Email">
  <textarea name="message" placeholder="What are you looking for?"></textarea>
  <input name="website" tabindex="-1" autocomplete="off" style="display:none">
  <label><input type="checkbox" required> I agree to be contacted about my enquiry.</label>
  <label><input type="checkbox" name="consent_whatsapp"> Send me updates on WhatsApp</label>
  <button type="submit">Send enquiry</button>
</form>`;
}

export function SourcesPanel({
  data,
  log,
}: {
  data: { sources: SourceRow[]; projects: { id: string; name: string }[]; canManage: boolean };
  log: LogRow[];
}) {
  const t = useTranslations("inbound");
  const { pending, error, run } = useRunner();
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
          <p className="text-ink-muted text-[13px]">{t("body")}</p>
        </div>
        {data.canManage ? <AddSource projects={data.projects} /> : null}
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      {data.sources.length === 0 ? (
        <Card className="p-6 text-[14px]">{t("empty")}</Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {data.sources.map((s) => (
            <SourceCard
              key={s.id}
              s={s}
              projects={data.projects}
              canManage={data.canManage}
              pending={pending}
              onTest={() =>
                run(
                  () => sendTestLead({ sourceId: s.id }),
                  async (d) => {
                    const r = await processTestLead({ inboundId: d.inboundId });
                    if (r.ok)
                      setNotice(
                        t("testSent", {
                          status: t(
                            `status.${r.data.status === "skipped" ? "received" : r.data.status}`,
                          ),
                        }),
                      );
                  },
                )
              }
              onRotate={() => {
                if (confirm(t("rotateConfirm"))) run(() => rotateSourceToken({ sourceId: s.id }));
              }}
              onDelete={() => {
                if (confirm(t("deleteConfirm"))) run(() => deleteSource({ sourceId: s.id }));
              }}
            />
          ))}
        </div>
      )}

      <InboundLog rows={log} canManage={data.canManage} />
    </div>
  );
}

export function SourceCard({
  s,
  projects,
  canManage,
  pending,
  onTest,
  onRotate,
  onDelete,
}: {
  s: SourceRow;
  projects: { id: string; name: string }[];
  canManage: boolean;
  pending: boolean;
  onTest: () => void;
  onRotate: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("inbound");
  const tl = useTranslations("leads.sources");
  const tc = useTranslations("common");
  const f = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const Icon = CHANNEL_ICON[s.channel];
  return (
    <Card className="space-y-4 p-5" data-testid={`source-${s.channel}`}>
      <div className="flex items-start gap-3">
        <span className="bg-brand-50 text-brand-800 grid size-10 shrink-0 place-items-center rounded-2xl">
          <Icon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-brand-900 truncate text-[16px] font-semibold">{s.name}</h3>
            {!s.active ? <StatusChip tone="neutral">{t("paused")}</StatusChip> : null}
          </div>
          <p className="text-ink-muted text-[12px]">
            {t(`channels.${s.channel}`)} · {tl(s.leadSource)}
            {s.projectName ? ` · ${s.projectName}` : ""}
          </p>
        </div>
      </div>
      <p className="text-ink-soft text-[13px]">
        {t("last30", { total: s.last30.total, created: s.last30.created })}
        {s.last30.problems ? (
          <span className="ml-2 text-rose-700">{t("problems", { n: s.last30.problems })}</span>
        ) : null}
        <br />
        <span className="text-ink-muted text-[12px]" suppressHydrationWarning>
          {s.lastReceivedAt
            ? t("lastReceived", { when: f.relativeTime(s.lastReceivedAt, now) })
            : t("never")}
        </span>
      </p>
      {s.channel === "meta" && !s.metaReady ? <Alert tone="info">{t("metaMissing")}</Alert> : null}

      {canManage ? (
        <details className="group">
          <summary className="text-brand-800 cursor-pointer text-[13px] font-medium">
            {t("channelHelp." + s.channel)}
          </summary>
          <div className="mt-3 space-y-3">
            {s.formUrl ? (
              <CopyField id={`form-${s.id}`} label={t("fields.formUrl")} value={s.formUrl} />
            ) : null}
            {s.url ? <CopyField id={`url-${s.id}`} label={t("fields.url")} value={s.url} /> : null}
            {s.googleKey ? (
              <CopyField id={`gk-${s.id}`} label={t("fields.googleKey")} value={s.googleKey} />
            ) : null}
            {s.verifyToken ? (
              <CopyField id={`vt-${s.id}`} label={t("fields.verifyToken")} value={s.verifyToken} />
            ) : null}
            {s.channel === "web_form" && s.url ? (
              <Field label={t("fields.htmlSnippet")} htmlFor={`html-${s.id}`}>
                <Textarea
                  id={`html-${s.id}`}
                  readOnly
                  rows={6}
                  className="font-mono text-[11px]"
                  value={snippet(s.url, s.form?.title ?? s.name)}
                />
              </Field>
            ) : null}
          </div>
        </details>
      ) : null}

      {canManage ? (
        <div className="flex flex-wrap gap-2">
          {s.formUrl ? (
            <Button asChild variant="outline" size="sm">
              <Link href={s.formUrl} target="_blank" rel="noopener">
                <Globe aria-hidden /> {t("fields.formUrl")}
              </Link>
            </Button>
          ) : null}
          <Button variant="secondary" size="sm" onClick={onTest} disabled={pending || !s.active}>
            <Send aria-hidden /> {t("sendTest")}
          </Button>
          <EditSource s={s} projects={projects} />
          <Button variant="ghost" size="sm" onClick={onRotate} disabled={pending}>
            <RefreshCw aria-hidden /> {t("rotate")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={onDelete}
            disabled={pending}
            aria-label={`${tc("delete")} ${s.name}`}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

function AddSource({ projects }: { projects: { id: string; name: string }[] }) {
  const t = useTranslations("inbound");
  const tc = useTranslations("common");
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<InboundChannel>("web_form");
  const [name, setName] = useState("");
  const [projectId, setProjectId] = useState("");
  const { pending, error, run } = useRunner();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus aria-hidden /> {t("add")}
        </Button>
      </DialogTrigger>
      <DialogContent title={t("add")} closeLabel={tc("close")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => createSource({ channel, name, projectId: projectId || null }),
              () => {
                setOpen(false);
                setName("");
              },
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field
            label={t("fields.channel")}
            htmlFor="src-channel"
            hint={t(`channelHelp.${channel}`)}
          >
            <Select
              id="src-channel"
              value={channel}
              onChange={(e) => setChannel(e.target.value as InboundChannel)}
            >
              {INBOUND_CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {t(`channels.${c}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("fields.name")} htmlFor="src-name">
            <Input
              id="src-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              minLength={2}
              maxLength={60}
            />
          </Field>
          <Field label={t("fields.project")} htmlFor="src-project">
            <Select
              id="src-project"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
            >
              <option value="">{t("fields.noProject")}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              {tc("cancel")}
            </Button>
            <Button type="submit" loading={pending}>
              {tc("create")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditSource({ s, projects }: { s: SourceRow; projects: { id: string; name: string }[] }) {
  const t = useTranslations("inbound");
  const tl = useTranslations("leads.sources");
  const tc = useTranslations("common");
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({
    name: s.name,
    leadSource: s.leadSource,
    subSource: s.subSource ?? "",
    projectId: s.projectId ?? "",
    active: s.active,
    appSecret: "",
    pageToken: "",
  });
  const [form, setForm] = useState<WebFormConfig>(
    s.form ?? {
      title: s.name,
      intro: null,
      askEmail: true,
      askBudget: false,
      askMessage: true,
      thanks: null,
    },
  );
  const { pending, error, run } = useRunner();
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) =>
    setV((p) => ({ ...p, [k]: val }));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          {tc("edit")}
        </Button>
      </DialogTrigger>
      <DialogContent
        title={s.name}
        closeLabel={tc("close")}
        className="max-h-[90vh] overflow-y-auto"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                updateSource({
                  sourceId: s.id,
                  ...v,
                  subSource: v.subSource || null,
                  projectId: v.projectId || null,
                  form: s.channel === "web_form" ? form : undefined,
                  appSecret: v.appSecret || undefined,
                  pageToken: v.pageToken || undefined,
                }),
              () => setOpen(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("fields.name")} htmlFor={`n-${s.id}`}>
            <Input
              id={`n-${s.id}`}
              value={v.name}
              onChange={(e) => set("name", e.target.value)}
              required
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("fields.leadSource")} htmlFor={`ls-${s.id}`}>
              <Select
                id={`ls-${s.id}`}
                value={v.leadSource}
                onChange={(e) => set("leadSource", e.target.value as LeadSource)}
              >
                {LEAD_SOURCES.map((x) => (
                  <option key={x} value={x}>
                    {tl(x)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("fields.subSource")} htmlFor={`ss-${s.id}`}>
              <Input
                id={`ss-${s.id}`}
                value={v.subSource}
                onChange={(e) => set("subSource", e.target.value)}
                maxLength={80}
              />
            </Field>
          </div>
          <Field label={t("fields.project")} htmlFor={`p-${s.id}`}>
            <Select
              id={`p-${s.id}`}
              value={v.projectId}
              onChange={(e) => set("projectId", e.target.value)}
            >
              <option value="">{t("fields.noProject")}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex items-center gap-3 text-[14px]">
            <Switch
              checked={v.active}
              onCheckedChange={(c) => set("active", c)}
              aria-label={t("fields.active")}
            />
            {t("fields.active")}
          </label>
          {s.channel === "meta" ? (
            <>
              <Field
                label={t("fields.appSecret")}
                htmlFor={`as-${s.id}`}
                hint={t("fields.keepSecret")}
              >
                <Input
                  id={`as-${s.id}`}
                  type="password"
                  autoComplete="off"
                  value={v.appSecret}
                  onChange={(e) => set("appSecret", e.target.value)}
                />
              </Field>
              <Field
                label={t("fields.pageToken")}
                htmlFor={`pt-${s.id}`}
                hint={t("fields.keepSecret")}
              >
                <Input
                  id={`pt-${s.id}`}
                  type="password"
                  autoComplete="off"
                  value={v.pageToken}
                  onChange={(e) => set("pageToken", e.target.value)}
                />
              </Field>
            </>
          ) : null}
          {s.channel === "web_form" ? (
            <div className="glass-inset space-y-3 rounded-2xl p-4">
              <Field label={t("fields.formTitle")} htmlFor={`ft-${s.id}`}>
                <Input
                  id={`ft-${s.id}`}
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  required
                />
              </Field>
              <Field label={t("fields.formIntro")} htmlFor={`fi-${s.id}`}>
                <Input
                  id={`fi-${s.id}`}
                  value={form.intro ?? ""}
                  onChange={(e) => setForm({ ...form, intro: e.target.value || null })}
                />
              </Field>
              <Field label={t("fields.thanks")} htmlFor={`fth-${s.id}`}>
                <Input
                  id={`fth-${s.id}`}
                  value={form.thanks ?? ""}
                  onChange={(e) => setForm({ ...form, thanks: e.target.value || null })}
                />
              </Field>
              {(["askEmail", "askBudget", "askMessage"] as const).map((k) => (
                <label key={k} className="flex items-center gap-3 text-[14px]">
                  <Switch
                    checked={form[k]}
                    onCheckedChange={(c) => setForm({ ...form, [k]: c })}
                    aria-label={t(`fields.${k}`)}
                  />
                  {t(`fields.${k}`)}
                </label>
              ))}
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              {tc("cancel")}
            </Button>
            <Button type="submit" loading={pending}>
              {tc("save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function InboundLog({ rows, canManage }: { rows: LogRow[]; canManage: boolean }) {
  const t = useTranslations("inbound");
  const f = useFormatter();
  const { pending, run } = useRunner();
  return (
    <section className="space-y-3">
      <h3 className="text-brand-900 text-[17px] font-semibold tracking-tight">{t("log")}</h3>
      {rows.length === 0 ? (
        <p className="text-ink-muted text-[14px]">{t("logEmpty")}</p>
      ) : (
        <Card surface="solid" className="overflow-x-auto p-0">
          <Table>
            <THead>
              <TR>
                <TH>{t("cols.when")}</TH>
                <TH>{t("cols.source")}</TH>
                <TH>{t("cols.status")}</TH>
                <TH>{t("cols.lead")}</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.id}>
                  <TD className="text-ink-soft text-[13px] whitespace-nowrap">
                    {f.dateTime(r.receivedAt, {
                      day: "numeric",
                      month: "short",
                      hour: "numeric",
                      minute: "2-digit",
                      timeZone: "Asia/Kolkata",
                    })}
                  </TD>
                  <TD className="text-[13px]">{r.sourceName}</TD>
                  <TD>
                    <StatusChip tone={STATUS_TONE[r.status]}>{t(`status.${r.status}`)}</StatusChip>
                    {r.error ? (
                      <span className="text-ink-muted ml-2 text-[12px]">
                        {t(`errors.${r.error}`)}
                      </span>
                    ) : null}
                  </TD>
                  <TD className="text-[13px]">
                    {r.leadId ? (
                      <Link
                        href={`/leads/${r.leadId}`}
                        className="tap-area text-brand-800 font-medium hover:underline"
                      >
                        {r.leadName}
                      </Link>
                    ) : r.status === "failed" && canManage ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={pending}
                        onClick={() =>
                          run(
                            () => retryInbound({ inboundId: r.id }),
                            async (d) => {
                              await processTestLead({ inboundId: d.inboundId });
                            },
                          )
                        }
                      >
                        {t("retry")}
                      </Button>
                    ) : null}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
    </section>
  );
}
