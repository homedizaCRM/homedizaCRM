"use client";
import {
  CalendarClock,
  CalendarPlus,
  MapPinned,
  MessageCircle,
  Phone,
  PhoneCall,
  Plus,
  RotateCw,
} from "lucide-react";
import Link from "next/link";
import { useNow, useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/misc";
import type { LeadFollowups } from "@/server/queries/followups";
import { failReason, type MessageStatus } from "@/lib/followup-options";
import { FailReasonText } from "@/components/today/failed-messages";
import { retryMessageAction, startCallAction } from "@/server/actions/followups";
import { formatDateTime } from "@/lib/format";
import { CallOutcomeDialog, TaskDialog, VisitDialog, WhatsappDialog } from "./dialogs";
import { TaskRow, VisitRow } from "./rows";

const MSG_TONE: Record<MessageStatus, ChipTone> = {
  queued: "neutral",
  sending: "neutral",
  sent: "sky",
  delivered: "sky",
  read: "emerald",
  failed: "rose",
  received: "emerald",
};

type Phone = { tel?: string | null; wa?: string | null; masked?: boolean } | null;

/** Call and WhatsApp in the sticky header. Masked users call through the firm's line. */
export function LeadContactActions({
  leadId,
  leadName,
  ownerName,
  phone,
  f,
  openWhatsapp = false,
  onChanged,
}: {
  leadId: string;
  leadName: string;
  ownerName: string | null;
  phone: Phone;
  f: LeadFollowups;
  /** Open the template dialog straight away (the list's WhatsApp button). */
  openWhatsapp?: boolean;
  /** Called when a call log or message dialog closes, so a caller holding a copy can reload. */
  onChanged?: () => void;
}) {
  const t = useTranslations("followups");
  const td = useTranslations("leads.detail");
  const { run, pending, error } = useRun();
  const [callId, setCallId] = useState<string | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [ringing, setRinging] = useState(false);
  const canWork = f.can.work && f.whatsapp.hasPhone;
  const canTemplate =
    canWork && f.whatsapp.mode !== "off" && f.whatsapp.consent && f.templates.length > 0;
  const [waOpen, setWaOpen] = useState(openWhatsapp && canTemplate);
  const bridge = f.calling.mode === "bridge";

  const startBridge = () =>
    run(async () => {
      const r = await startCallAction({ leadId });
      if (r.ok) {
        setCallId(r.data.id);
        setRinging(true);
      }
      return r;
    });

  return (
    <div className="flex flex-col items-stretch gap-2 sm:items-end">
      <div className="flex flex-wrap gap-2">
        {phone?.tel ? (
          <Button asChild variant="secondary">
            <a href={`tel:${phone.tel}`} onClick={() => setTimeout(() => setLogOpen(true), 800)}>
              <Phone aria-hidden /> {td("call")}
            </a>
          </Button>
        ) : canWork && bridge && f.calling.myPhone ? (
          <Button variant="secondary" onClick={startBridge} disabled={pending}>
            <PhoneCall aria-hidden /> {pending ? t("call.calling") : t("call.call")}
          </Button>
        ) : null}
        {canWork ? (
          <Button variant="ghost" onClick={() => setLogOpen(true)}>
            {t("call.log")}
          </Button>
        ) : null}
        {canTemplate ? (
          <Button variant="whatsapp" onClick={() => setWaOpen(true)}>
            <MessageCircle aria-hidden /> {td("whatsapp")}
          </Button>
        ) : phone?.wa ? (
          <Button asChild variant="whatsapp">
            <a href={`https://wa.me/${phone.wa}`} target="_blank" rel="noopener noreferrer">
              <MessageCircle aria-hidden /> {td("whatsapp")}
            </a>
          </Button>
        ) : null}
      </div>
      {phone?.masked && canWork && bridge && !f.calling.myPhone ? (
        <p className="text-ink-muted max-w-xs text-[12px]">
          {t("call.needPhone")}{" "}
          <Link href="/settings/security" className="tap-area text-brand-700 underline">
            {t("call.setPhone")}
          </Link>
        </p>
      ) : phone?.masked && canWork && !bridge ? (
        <p className="text-ink-muted max-w-xs text-[12px]">{t("call.off")}</p>
      ) : null}
      {canWork && f.whatsapp.mode !== "off" && !f.whatsapp.consent ? (
        <p className="text-ink-muted max-w-xs text-[12px]">{t("whatsapp.noConsent")}</p>
      ) : null}
      {ringing ? (
        <Alert tone="info" className="max-w-sm text-[13px]">
          {t("call.ringing")}{" "}
          <button
            type="button"
            className="font-medium underline"
            onClick={() => {
              setRinging(false);
              setLogOpen(true);
            }}
          >
            {t("call.log")}
          </button>
        </Alert>
      ) : f.pendingCall && canWork ? (
        <button
          type="button"
          className="text-[12px] text-amber-800 underline"
          onClick={() => {
            setCallId(f.pendingCall);
            setLogOpen(true);
          }}
        >
          {t("call.pending")}
        </button>
      ) : null}
      {error ? <p className="text-[12px] text-rose-700">{error}</p> : null}
      {logOpen ? (
        <CallOutcomeDialog
          open={logOpen}
          onOpenChange={(o) => {
            setLogOpen(o);
            if (!o) {
              setCallId(null);
              onChanged?.();
            }
          }}
          leadId={leadId}
          callId={callId ?? f.pendingCall}
        />
      ) : null}
      {waOpen ? (
        <WhatsappDialog
          open={waOpen}
          onOpenChange={(o) => {
            setWaOpen(o);
            if (!o) onChanged?.();
          }}
          leadId={leadId}
          templates={f.templates}
          testMode={f.whatsapp.mode === "test"}
          preview={{
            "lead.first_name": leadName.split(/\s+/)[0] ?? leadName,
            "lead.name": leadName,
            ...(ownerName ? { "agent.name": ownerName } : {}),
          }}
        />
      ) : null}
    </div>
  );
}

/** Right rail: next tasks, site visits, recent WhatsApp messages. */
export function LeadFollowupRail({ leadId, f }: { leadId: string; f: LeadFollowups }) {
  const t = useTranslations("followups");
  const td = useTranslations("leads.detail");
  const now = useNow({ updateInterval: 60_000 });
  const [taskOpen, setTaskOpen] = useState(false);
  const [visitOpen, setVisitOpen] = useState(false);
  const upcoming = f.visits.filter((v) => v.status === "scheduled" || v.status === "confirmed");
  const past = f.visits
    .filter((v) => !(v.status === "scheduled" || v.status === "confirmed"))
    .slice(-3);
  const editContext = { projects: f.projects, agents: f.assignees, templates: f.templates };
  return (
    <>
      <Card className="p-5" data-testid="next-task">
        <div className="mb-1 flex items-center justify-between gap-2">
          <h2 className="text-brand-900 flex items-center gap-2 text-[17px] font-semibold">
            <CalendarClock className="text-brand-700 size-5" aria-hidden /> {td("nextTask")}
          </h2>
          {f.can.tasks ? (
            <Button size="sm" variant="secondary" onClick={() => setTaskOpen(true)}>
              <Plus aria-hidden /> {t("tasks.add")}
            </Button>
          ) : null}
        </div>
        {f.openTasks.length ? (
          <ul className="divide-line divide-y">
            {f.openTasks.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                canManage={f.can.tasks}
                assignees={f.assignees}
                now={now}
              />
            ))}
          </ul>
        ) : (
          <p className="text-ink-muted text-[13px]">{td("nextTaskEmpty")}</p>
        )}
        {f.doneTasks.length ? (
          <details className="mt-2">
            <summary className="text-ink-muted cursor-pointer text-[12px]">
              {t("tasks.recentDone")}
            </summary>
            <ul className="mt-1 space-y-1">
              {f.doneTasks.map((d) => (
                <li key={d.id} className="text-ink-muted text-[12px] line-through">
                  {d.title}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </Card>

      <Card className="p-5" data-testid="lead-visits">
        <div className="mb-1 flex items-center justify-between gap-2">
          <h2 className="text-brand-900 flex items-center gap-2 text-[17px] font-semibold">
            <MapPinned className="text-brand-700 size-5" aria-hidden /> {t("visits.title")}
          </h2>
          {f.can.visits ? (
            <Button size="sm" variant="secondary" onClick={() => setVisitOpen(true)}>
              <CalendarPlus aria-hidden /> {t("visits.book")}
            </Button>
          ) : null}
        </div>
        {f.visits.length ? (
          <ul>
            {[...upcoming, ...past].map((v) => (
              <VisitRow
                key={v.id}
                v={v}
                canManage={f.can.visits}
                showLead={false}
                compact
                now={now}
                editContext={editContext}
              />
            ))}
          </ul>
        ) : (
          <p className="text-ink-muted text-[13px]">{t("visits.none")}</p>
        )}
      </Card>

      {f.messages.length ? (
        <Card className="p-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-brand-900 flex items-center gap-2 text-[17px] font-semibold">
              <MessageCircle className="text-whatsapp size-5" aria-hidden />{" "}
              {t("whatsapp.messages")}
            </h2>
            <Link
              href={`/inbox/${leadId}`}
              className={buttonVariants({ variant: "ghost" })}
              data-testid="open-chat"
            >
              {t("whatsapp.openChat")}
            </Link>
          </div>
          <ul className="space-y-2">
            {f.messages.slice(0, 5).map((m) => (
              <li
                key={m.id}
                data-testid="message-row"
                className="flex items-center justify-between gap-2 text-[13px]"
              >
                <span className="min-w-0">
                  <span className="text-ink block truncate">
                    {m.templateName ??
                      (m.direction === "in" ? t("whatsapp.fromBuyer") : t("whatsapp.reply"))}
                  </span>
                  <span className="text-ink-muted text-[11px]">{formatDateTime(m.createdAt)}</span>
                  {m.status === "failed" ? (
                    <span className="block text-[12px] text-rose-700" data-testid="fail-reason">
                      <FailReasonText reason={failReason(m.error)} />
                    </span>
                  ) : null}
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <StatusChip tone={MSG_TONE[m.status]}>
                    {t(`whatsapp.status.${m.status}`)}
                  </StatusChip>
                  {m.status === "failed" && f.can.work ? <RetryButton messageId={m.id} /> : null}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {taskOpen ? (
        <TaskDialog
          open={taskOpen}
          onOpenChange={setTaskOpen}
          leadId={leadId}
          assignees={f.assignees}
        />
      ) : null}
      {visitOpen ? (
        <VisitDialog
          open={visitOpen}
          onOpenChange={setVisitOpen}
          leadId={leadId}
          projects={f.projects}
          agents={f.assignees}
          templates={f.templates}
          canConfirm={f.can.work && f.whatsapp.consent && f.whatsapp.mode !== "off"}
        />
      ) : null}
    </>
  );
}

/** M14: send a failed WhatsApp message again (same consent and number checks as a new send). */
function RetryButton({ messageId }: { messageId: string }) {
  const t = useTranslations("today.failed");
  const { run, pending, error } = useRun();
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        loading={pending}
        onClick={() => run(() => retryMessageAction({ messageId }))}
      >
        <RotateCw aria-hidden /> {t("retry")}
      </Button>
      {error ? <span className="text-[11px] text-rose-700">{error}</span> : null}
    </>
  );
}
