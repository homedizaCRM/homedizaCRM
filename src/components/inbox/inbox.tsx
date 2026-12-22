"use client";
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  ExternalLink,
  FileText,
  FlaskConical,
  Image as ImageIcon,
  MapPin,
  MessageCircle,
  Mic,
  RotateCcw,
  Search,
  Send,
  UserRound,
  Video,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { WhatsappDialog } from "@/components/followups/dialogs";
import { useRun } from "@/components/leads/lead-panels";
import { FailReasonText } from "@/components/today/failed-messages";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import {
  markChatReadAction,
  replyInChatAction,
  setChatDoneAction,
  simulateIncomingAction,
} from "@/server/actions/wa-inbox";
import type { ChatData, InboxListData } from "@/server/queries/wa-inbox";
import { cn } from "@/lib/cn";
import { failReason } from "@/lib/followup-options";
import { formatDate, formatTime, istDateKey } from "@/lib/format";
import { INBOX_FILTERS, REPLY_MAX, type InboxFilter, type MediaType } from "@/lib/whatsapp-inbox";

const TONES = new Set<ChipTone>(["emerald", "amber", "orange", "rose", "sky", "violet", "neutral"]);
const toneOf = (t: string): ChipTone => (TONES.has(t as ChipTone) ? (t as ChipTone) : "neutral");

/** Short time for a list row: today → 4:05 pm, otherwise 18 Dec 2026. */
function when(d: Date | string) {
  return istDateKey(d) === istDateKey(new Date()) ? formatTime(d) : formatDate(d);
}

/** Refresh the screen every 10 s while it is visible, so new buyer messages show up. */
export function AutoRefresh({ seconds = 10 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return null;
}

// ---- List ------------------------------------------------------------------------------------------

export function InboxList({
  d,
  activeLeadId,
  canSimulate,
}: {
  d: InboxListData;
  activeLeadId?: string;
  canSimulate: boolean;
}) {
  const t = useTranslations("inbox");
  const qs = (f: InboxFilter) => `?filter=${f}${d.q ? `&q=${encodeURIComponent(d.q)}` : ""}`;
  const base = activeLeadId ? `/inbox/${activeLeadId}` : "/inbox";
  return (
    <Card surface="solid" className="flex min-w-0 flex-col p-3" data-testid="inbox-list">
      <nav aria-label={t("filtersLabel")} className="mb-3 flex gap-1 overflow-x-auto">
        {INBOX_FILTERS.map((f) => {
          const n = f === "done" ? 0 : d.unread[f];
          return (
            <Link
              key={f}
              href={`${base}${qs(f)}`}
              aria-current={f === d.filter ? "page" : undefined}
              className={cn(
                "focus-visible:ring-brand-600 inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
                f === d.filter
                  ? "bg-brand-900 text-white"
                  : "text-ink-soft hover:bg-brand-50 hover:text-brand-900",
              )}
            >
              {t(`filters.${f}`)}
              {n > 0 ? (
                <span
                  className={cn(
                    "min-w-5 rounded-full px-1.5 text-center text-[11px] leading-5 font-semibold",
                    f === d.filter ? "bg-mint text-brand-950" : "bg-brand-100 text-brand-800",
                  )}
                >
                  {n}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>
      <form action={base} className="relative mb-2">
        <input type="hidden" name="filter" value={d.filter} />
        <Search
          className="text-ink-muted pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
          aria-hidden
        />
        <Input
          name="q"
          defaultValue={d.q}
          placeholder={t("search")}
          aria-label={t("search")}
          className="pl-9"
        />
      </form>
      {d.rows.length === 0 ? (
        <p className="text-ink-muted px-2 py-8 text-center text-[14px]">{t(`empty.${d.filter}`)}</p>
      ) : (
        <ul className="divide-line/70 -mx-1 divide-y">
          {d.rows.map((r) => (
            <li key={r.leadId}>
              <Link
                href={`/inbox/${r.leadId}${qs(d.filter)}`}
                aria-current={r.leadId === activeLeadId ? "page" : undefined}
                data-testid={`chat-row-${r.leadId}`}
                className={cn(
                  "focus-visible:ring-brand-600 flex min-h-16 gap-3 rounded-xl px-2 py-2.5 transition-colors focus-visible:ring-2 focus-visible:outline-none",
                  r.leadId === activeLeadId ? "bg-brand-50" : "hover:bg-brand-50/60",
                )}
              >
                <span className="bg-brand-100 text-brand-800 inline-flex size-10 shrink-0 items-center justify-center rounded-full text-[14px] font-semibold">
                  {r.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span
                      className={cn(
                        "text-ink min-w-0 flex-1 truncate text-[14px]",
                        r.unread > 0 ? "font-semibold" : "font-medium",
                      )}
                    >
                      {r.name}
                    </span>
                    <span className="text-ink-muted shrink-0 text-[11px]">
                      {when(r.lastMessageAt)}
                    </span>
                  </span>
                  <span className="mt-0.5 flex items-center gap-2">
                    <span className="text-ink-soft min-w-0 flex-1 truncate text-[13px]">
                      {r.lastDirection === "out" ? `${t("you")}: ` : ""}
                      {r.preview ?? t("noPreview")}
                    </span>
                    {r.unread > 0 ? (
                      <span
                        className="bg-whatsapp min-w-5 rounded-full px-1.5 text-center text-[11px] leading-5 font-semibold text-white"
                        aria-label={t("unread", { count: r.unread })}
                      >
                        {r.unread}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-ink-muted mt-0.5 block truncate text-[11px]">
                    {r.ownerName ?? t("unassigned")} · {r.stage}
                    {r.windowOpen ? "" : ` · ${t("windowClosedShort")}`}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {canSimulate ? <NewNumberTest /> : null}
    </Card>
  );
}

/** Demo only: a message from a new number, which makes a new lead. */
function NewNumberTest() {
  const t = useTranslations("inbox.test");
  const router = useRouter();
  const { run, pending, error } = useRun();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(t("newDefault"));
  if (!open)
    return (
      <Button variant="ghost" className="mt-2 self-start" onClick={() => setOpen(true)}>
        <FlaskConical aria-hidden />
        {t("newOpen")}
      </Button>
    );
  return (
    <div className="glass-inset mt-3 space-y-2 rounded-2xl p-3" data-testid="test-new">
      <p className="text-ink-muted text-[12px]">{t("newHelp")}</p>
      <Field label={t("text")} htmlFor="inbox-test-new">
        <Input
          id="inbox-test-new"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={500}
        />
      </Field>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          loading={pending}
          onClick={() =>
            run(
              () => simulateIncomingAction({ from: "new", text }),
              () => {
                setOpen(false);
                router.refresh();
              },
            )
          }
        >
          {t("send")}
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
}

// ---- Chat ------------------------------------------------------------------------------------------

const MEDIA_ICON: Record<MediaType, LucideIcon> = {
  image: ImageIcon,
  document: FileText,
  audio: Mic,
  video: Video,
  sticker: ImageIcon,
  location: MapPin,
  contacts: UserRound,
  other: FileText,
};

type Msg = ChatData["messages"][number];

function Bubble({ m }: { m: Msg }) {
  const t = useTranslations("inbox");
  const ts = useTranslations("followups.whatsapp.status");
  const out = m.direction === "out";
  const Icon = m.mediaType ? MEDIA_ICON[m.mediaType] : null;
  return (
    <li className={cn("flex", out ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[85%] rounded-2xl px-3.5 py-2 text-[14px] sm:max-w-[70%]",
          out
            ? "bg-brand-50 border-brand-100 text-ink rounded-br-md border"
            : "border-line text-ink rounded-bl-md border bg-white",
        )}
        data-testid={out ? "bubble-out" : "bubble-in"}
      >
        {m.kind === "template" ? (
          <p className="text-brand-700 mb-0.5 text-[11px] font-medium">
            {t("template", { name: m.template ?? "" })}
          </p>
        ) : null}
        {Icon ? (
          <p className="text-ink-soft flex items-center gap-1.5 text-[13px]">
            <Icon className="size-4" aria-hidden />
            {t(`media.${m.mediaType!}`)}
          </p>
        ) : null}
        {m.text ? (
          <p className="break-words whitespace-pre-wrap">{m.text}</p>
        ) : !Icon ? (
          <p className="text-ink-muted italic">{t("textRemoved")}</p>
        ) : null}
        <p className="text-ink-muted mt-1 flex items-center justify-end gap-1 text-[11px]">
          {out && m.sentBy ? <span className="truncate">{m.sentBy} ·</span> : null}
          <span>{formatTime(m.at)}</span>
          {out ? (
            m.status === "read" ? (
              <CheckCheck className="text-whatsapp size-3.5" aria-label={ts("read")} />
            ) : m.status === "delivered" ? (
              <CheckCheck className="size-3.5" aria-label={ts("delivered")} />
            ) : m.status === "sent" ? (
              <Check className="size-3.5" aria-label={ts("sent")} />
            ) : m.status === "failed" ? null : (
              <Clock className="size-3.5" aria-label={ts(m.status)} />
            )
          ) : null}
        </p>
        {out && m.status === "failed" ? (
          <p className="mt-1 text-[12px] text-rose-700">
            {ts("failed")} · <FailReasonText reason={failReason(m.error)} />
          </p>
        ) : null}
      </div>
    </li>
  );
}

export function ChatView({ d, backHref }: { d: ChatData; backHref: string }) {
  const t = useTranslations("inbox");
  const router = useRouter();
  const { run, pending, error } = useRun();
  const read = useRun();
  const end = useRef<HTMLLIElement>(null);
  const [waOpen, setWaOpen] = useState(false);
  const unread = d.thread?.unread ?? 0;
  const last = d.messages[d.messages.length - 1]?.id;

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [last]);
  // Opening the chat (or new messages arriving while it is open) marks it read, once per change.
  const markedFor = useRef("");
  const markRead = read.run;
  const hasThread = !!d.thread;
  useEffect(() => {
    const key = `${d.lead.id}:${unread}`;
    if (unread > 0 && hasThread && markedFor.current !== key) {
      markedFor.current = key;
      markRead(() => markChatReadAction({ leadId: d.lead.id }));
    }
  }, [unread, d.lead.id, hasThread, markRead]);

  return (
    <Card surface="solid" className="flex min-w-0 flex-col" data-testid="chat">
      <header className="border-line/70 flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Link
            href={backHref}
            className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "shrink-0 lg:hidden")}
            aria-label={t("back")}
          >
            <ArrowLeft aria-hidden />
          </Link>
          <div className="min-w-0 flex-1">
            <h2 className="text-brand-900 truncate text-[17px] font-semibold tracking-tight">
              {d.lead.name}
            </h2>
            <p className="text-ink-muted mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
              <StatusChip tone={toneOf(d.lead.stageTone)}>{d.lead.stage}</StatusChip>
              <span>{d.lead.ownerName ?? t("unassigned")}</span>
              {d.lead.phone ? <span>· {d.lead.phone.display}</span> : null}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/leads/${d.lead.id}`} className={buttonVariants({ variant: "outline" })}>
            <ExternalLink aria-hidden />
            {t("openLead")}
          </Link>
          {d.thread && d.can.send ? (
            <Button
              variant="secondary"
              loading={pending}
              onClick={() =>
                run(() => setChatDoneAction({ leadId: d.lead.id, done: !d.thread!.done }))
              }
            >
              {d.thread.done ? <RotateCcw aria-hidden /> : <Check aria-hidden />}
              {d.thread.done ? t("reopen") : t("done")}
            </Button>
          ) : null}
        </div>
      </header>

      <ol
        className="max-h-[60dvh] min-h-64 flex-1 space-y-2 overflow-y-auto p-4"
        aria-label={t("conversation")}
        data-testid="chat-messages"
      >
        {d.messages.length === 0 ? (
          <li className="text-ink-muted py-10 text-center text-[14px]">{t("noMessages")}</li>
        ) : null}
        {d.messages.map((m, i) => {
          const prev = d.messages[i - 1];
          const sep = !prev || istDateKey(prev.at) !== istDateKey(m.at);
          return (
            <Group key={m.id} sep={sep ? formatDate(m.at) : null}>
              <Bubble m={m} />
            </Group>
          );
        })}
        <li ref={end} aria-hidden />
      </ol>

      <div className="border-line/70 space-y-3 border-t p-4">
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Composer d={d} onTemplate={() => setWaOpen(true)} />
        {d.can.simulate ? <LeadTest leadId={d.lead.id} /> : null}
      </div>

      {d.can.send && d.templates.length ? (
        <WhatsappDialog
          open={waOpen}
          onOpenChange={(o) => {
            setWaOpen(o);
            if (!o) router.refresh();
          }}
          leadId={d.lead.id}
          templates={d.templates}
          testMode={d.whatsapp.mode === "test"}
          preview={{ "lead.first_name": d.lead.firstName, "lead.name": d.lead.name }}
        />
      ) : null}
    </Card>
  );
}

function Group({ sep, children }: { sep: string | null; children: React.ReactNode }) {
  return (
    <>
      {sep ? (
        <li className="flex justify-center py-1" aria-hidden>
          <span className="glass-inset text-ink-muted rounded-full px-3 py-0.5 text-[11px]">
            {sep}
          </span>
        </li>
      ) : null}
      {children}
    </>
  );
}

function Composer({ d, onTemplate }: { d: ChatData; onTemplate: () => void }) {
  const t = useTranslations("inbox.composer");
  const { run, pending, error, fieldErr } = useRun();
  const [text, setText] = useState("");
  if (!d.can.send) return <p className="text-ink-muted text-[13px]">{t("readOnly")}</p>;
  if (!d.whatsapp.hasPhone) return <Alert tone="info">{t("noPhone")}</Alert>;
  if (!d.whatsapp.consent) return <Alert tone="info">{t("noConsent")}</Alert>;
  if (d.whatsapp.mode === "off") return <Alert tone="info">{t("notSetUp")}</Alert>;
  const templateButton = d.templates.length ? (
    <Button variant="outline" onClick={onTemplate}>
      <MessageCircle aria-hidden />
      {t("template")}
    </Button>
  ) : null;
  if (!d.window.open)
    return (
      <div className="space-y-3">
        <Alert tone="info">{d.thread ? t("windowClosed") : t("noChat")}</Alert>
        {templateButton}
      </div>
    );
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () => replyInChatAction({ leadId: d.lead.id, text }),
          () => setText(""),
        );
      }}
    >
      <Field label={t("label")} htmlFor="inbox-reply" error={fieldErr("text")}>
        <Textarea
          id="inbox-reply"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={REPLY_MAX}
          rows={2}
          placeholder={t("placeholder")}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey))
              e.currentTarget.form?.requestSubmit();
          }}
        />
      </Field>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="whatsapp" loading={pending} disabled={!text.trim()}>
          <Send aria-hidden />
          {t("send")}
        </Button>
        {templateButton}
        {d.window.endsAt ? (
          <span className="text-ink-muted text-[12px]">
            {t("windowUntil", {
              time: `${formatDate(d.window.endsAt)}, ${formatTime(d.window.endsAt)}`,
            })}
          </span>
        ) : null}
      </div>
    </form>
  );
}

/** Demo only: pretend this buyer wrote. */
function LeadTest({ leadId }: { leadId: string }) {
  const t = useTranslations("inbox.test");
  const { run, pending, error } = useRun();
  const [text, setText] = useState(t("leadDefault"));
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Button variant="ghost" onClick={() => setOpen(true)}>
        <FlaskConical aria-hidden />
        {t("leadOpen")}
      </Button>
    );
  return (
    <div className="glass-inset space-y-2 rounded-2xl p-3" data-testid="test-lead">
      <p className="text-ink-muted text-[12px]">{t("leadHelp")}</p>
      <Field label={t("text")} htmlFor="inbox-test-lead">
        <Input
          id="inbox-test-lead"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={500}
        />
      </Field>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          loading={pending}
          onClick={() =>
            run(
              () => simulateIncomingAction({ from: "lead", leadId, text }),
              () => setOpen(false),
            )
          }
        >
          {t("send")}
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
}

/** For the /design page. */
export function InboxBubblesDemo() {
  const t = useTranslations("inbox");
  const now = new Date();
  const msgs: Msg[] = [
    {
      id: "a",
      direction: "in",
      kind: "text",
      mediaType: null,
      template: null,
      status: "received",
      error: null,
      at: now,
      sentBy: null,
      text: "Hi, is the 3 BHK in Tower A still available?",
    },
    {
      id: "b",
      direction: "out",
      kind: "text",
      mediaType: null,
      template: null,
      status: "read",
      error: null,
      at: now,
      sentBy: "Nidhi Mehta",
      text: "Yes! A-1001 is open. Shall I book a site visit for Sunday?",
    },
    {
      id: "c",
      direction: "in",
      kind: "media",
      mediaType: "image",
      template: null,
      status: "received",
      error: null,
      at: now,
      sentBy: null,
      text: "This floor plan?",
    },
  ];
  return (
    <ol className="space-y-2" aria-label={t("conversation")}>
      {msgs.map((m) => (
        <Bubble key={m.id} m={m} />
      ))}
    </ol>
  );
}
