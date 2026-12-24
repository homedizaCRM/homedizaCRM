"use client";
import { LostReasonFields, type LostPick } from "@/components/winback/lost-reason";
import {
  CalendarPlus,
  ExternalLink,
  History,
  ListPlus,
  MessageCircle,
  MoreHorizontal,
  Phone,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, useTransition } from "react";
import { TaskDialog, VisitDialog } from "@/components/followups/dialogs";
import { LeadContactActions } from "@/components/followups/lead-followups";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { leadQuickPanel, type LeadQuickPanel } from "@/server/actions/lead-quick";
import { addNoteAction, changeStageAction } from "@/server/actions/leads";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useRun } from "@/components/crm/use-run";
import { useActivityLabel } from "./activity-label";

type RowLead = {
  id: string;
  name: string;
  ownerName: string | null;
  phone: { display: string; masked: boolean; tel?: string | null; wa?: string | null } | null;
};

const ICON_BTN =
  "press inline-flex size-10 items-center justify-center rounded-full transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none [&_svg]:size-4";

/**
 * Call, WhatsApp and "more" on one lead in the list. "More" (and WhatsApp, and Call for masked
 * users) opens a panel that loads this one lead on demand, through the same scope as its page.
 */
export function LeadRowActions({ lead, className }: { lead: RowLead; className?: string }) {
  const t = useTranslations("leads.rowActions");
  const [open, setOpen] = useState<null | "panel" | "whatsapp">(null);
  return (
    <div className={cn("relative z-10 flex items-center gap-1", className)}>
      {lead.phone?.tel ? (
        <a
          href={`tel:${lead.phone.tel}`}
          className={cn(ICON_BTN, "text-brand-900 hover:bg-brand-50")}
          aria-label={t("call", { name: lead.name })}
          title={t("call", { name: lead.name })}
        >
          <Phone aria-hidden />
        </a>
      ) : lead.phone ? (
        <button
          type="button"
          className={cn(ICON_BTN, "text-brand-900 hover:bg-brand-50")}
          aria-label={t("call", { name: lead.name })}
          title={t("call", { name: lead.name })}
          onClick={() => setOpen("panel")}
        >
          <Phone aria-hidden />
        </button>
      ) : null}
      {lead.phone ? (
        <button
          type="button"
          className={cn(ICON_BTN, "text-whatsapp hover:bg-whatsapp/10")}
          aria-label={t("whatsapp", { name: lead.name })}
          title={t("whatsapp", { name: lead.name })}
          onClick={() => setOpen("whatsapp")}
        >
          <MessageCircle aria-hidden />
        </button>
      ) : null}
      <button
        type="button"
        className={cn(ICON_BTN, "text-ink-soft hover:bg-brand-50 hover:text-brand-900")}
        aria-label={t("more", { name: lead.name })}
        title={t("moreShort")}
        onClick={() => setOpen("panel")}
        data-testid="lead-row-more"
      >
        <MoreHorizontal aria-hidden />
      </button>
      {open ? (
        <QuickPanel lead={lead} openWhatsapp={open === "whatsapp"} onClose={() => setOpen(null)} />
      ) : null}
    </div>
  );
}

function QuickPanel({
  lead,
  openWhatsapp,
  onClose,
}: {
  lead: RowLead;
  openWhatsapp: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("leads.rowActions");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const [data, setData] = useState<LeadQuickPanel | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [, start] = useTransition();

  const load = useCallback(
    () =>
      start(async () => {
        const r = await leadQuickPanel({ leadId: lead.id });
        if (r.ok) {
          setData(r.data);
          setLoadError(null);
        } else setLoadError(te(r.error.code));
      }),
    [lead.id, te],
  );
  useEffect(() => {
    load();
  }, [load, version]);
  const reload = () => setVersion((v) => v + 1);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={lead.name}
        description={t("description")}
        closeLabel={tc("close")}
        className="max-h-[90dvh] max-w-2xl overflow-y-auto"
        data-testid="lead-quick-panel"
      >
        {loadError ? <Alert tone="error">{loadError}</Alert> : null}
        {!data && !loadError ? (
          <p className="text-ink-muted text-[14px]" role="status">
            {t("loading")}
          </p>
        ) : null}
        {data ? (
          <PanelBody lead={lead} d={data} openWhatsapp={openWhatsapp} onChanged={reload} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PanelBody({
  lead,
  d,
  openWhatsapp,
  onChanged,
}: {
  lead: RowLead;
  d: LeadQuickPanel;
  openWhatsapp: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations("leads.rowActions");
  const label = useActivityLabel();
  const { run, pending, error } = useRun();
  const [stageId, setStageId] = useState(d.stageId);
  const [lost, setLost] = useState<LostPick>({ code: null, note: "" });
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [taskOpen, setTaskOpen] = useState(false);
  const [visitOpen, setVisitOpen] = useState(false);
  const f = d.followups;
  const picked = d.stages.find((s) => s.id === stageId);
  const done = (msg: string) => () => {
    setSaved(msg);
    onChanged();
  };

  return (
    <div className="space-y-5">
      {error ? <Alert tone="error">{error}</Alert> : null}
      {saved ? <Alert tone="success">{saved}</Alert> : null}

      <section aria-labelledby="qa-reach" className="space-y-2">
        <h3
          id="qa-reach"
          className="text-ink-muted text-[12px] font-medium tracking-wide uppercase"
        >
          {t("reach")}
        </h3>
        {lead.phone ? (
          <p className="text-ink-soft text-[13px] tabular-nums">{lead.phone.display}</p>
        ) : null}
        <LeadContactActions
          leadId={lead.id}
          leadName={lead.name}
          ownerName={lead.ownerName}
          phone={lead.phone}
          f={f}
          openWhatsapp={openWhatsapp}
          onChanged={onChanged}
        />
      </section>

      {d.can.update ? (
        <section aria-labelledby="qa-update" className="glass-inset space-y-3 rounded-2xl p-4">
          <h3 id="qa-update" className="text-brand-900 text-[15px] font-semibold">
            {t("update")}
          </h3>
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              run(
                () =>
                  changeStageAction({
                    leadId: lead.id,
                    stageId,
                    ...(picked?.category === "lost"
                      ? { lostReasonCode: lost.code, lostReason: lost.note.trim() || null }
                      : {}),
                  }),
                done(t("stageSaved")),
              );
            }}
          >
            <label className="flex-1 space-y-1">
              <span className="text-ink-soft text-[13px]">{t("stage")}</span>
              <Select value={stageId} onChange={(e) => setStageId(e.target.value)}>
                {d.stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </label>
            {picked?.category === "lost" ? (
              <div className="flex-1 space-y-2">
                <LostReasonFields value={lost} onChange={setLost} idPrefix={`qa-lost-${lead.id}`} />
              </div>
            ) : null}
            <Button
              type="submit"
              disabled={
                pending || stageId === d.stageId || (picked?.category === "lost" && !lost.code)
              }
              loading={pending}
            >
              {t("saveStage")}
            </Button>
          </form>

          <div className="flex flex-wrap gap-2">
            {f.can.tasks ? (
              <Button variant="secondary" onClick={() => setTaskOpen(true)}>
                <ListPlus aria-hidden /> {t("addTask")}
              </Button>
            ) : null}
            {f.can.visits ? (
              <Button variant="secondary" onClick={() => setVisitOpen(true)}>
                <CalendarPlus aria-hidden /> {t("bookVisit")}
              </Button>
            ) : null}
          </div>

          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!note.trim()) return;
              run(
                () => addNoteAction({ leadId: lead.id, body: note }),
                () => {
                  setNote("");
                  done(t("noteSaved"))();
                },
              );
            }}
          >
            <label htmlFor={`qa-note-${lead.id}`} className="text-ink-soft text-[13px]">
              {t("note")}
            </label>
            <Textarea
              id={`qa-note-${lead.id}`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("notePlaceholder")}
              maxLength={4000}
              rows={2}
            />
            <div className="flex justify-end">
              <Button
                type="submit"
                variant="secondary"
                disabled={pending || !note.trim()}
                loading={pending}
              >
                {t("addNote")}
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      <section aria-labelledby="qa-next" className="space-y-2">
        <h3 id="qa-next" className="text-brand-900 text-[15px] font-semibold">
          {t("nextTasks")}
        </h3>
        {f.openTasks.length ? (
          <ul className="space-y-1.5">
            {f.openTasks.slice(0, 3).map((task) => (
              <li key={task.id} className="flex justify-between gap-3 text-[14px]">
                <span className="text-ink min-w-0 truncate">{task.title}</span>
                <span className="text-ink-muted shrink-0 text-[12px]">
                  {formatDateTime(task.dueAt)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-muted text-[13px]">{t("noTasks")}</p>
        )}
      </section>

      <section aria-labelledby="qa-history" className="space-y-2" data-testid="lead-quick-history">
        <h3
          id="qa-history"
          className="text-brand-900 flex items-center gap-2 text-[15px] font-semibold"
        >
          <History className="text-brand-700 size-4" aria-hidden /> {t("history")}
        </h3>
        {d.timeline.length === 0 && d.looseNotes.length === 0 ? (
          <p className="text-ink-muted text-[13px]">{t("noHistory")}</p>
        ) : (
          <ol className="border-brand-100 space-y-3 border-l-2 pl-4">
            {d.timeline.map((a) => (
              <li key={a.id} className="text-[14px]">
                <p className="text-ink">{label(a.kind, a.data)}</p>
                {a.note ? (
                  <p className="text-ink-soft mt-0.5 line-clamp-3 text-[13px] whitespace-pre-wrap">
                    {a.note.body}
                  </p>
                ) : null}
                <p className="text-ink-muted text-[12px]">
                  {[a.actorName, formatDateTime(a.at)].filter(Boolean).join(" · ")}
                </p>
              </li>
            ))}
            {d.looseNotes.map((n) => (
              <li key={n.id} className="text-ink-soft text-[13px] whitespace-pre-wrap">
                {n.body}
              </li>
            ))}
          </ol>
        )}
      </section>

      <div className="flex justify-end">
        <Button asChild variant="ghost">
          <Link href={`/leads/${lead.id}`}>
            <ExternalLink aria-hidden /> {t("openLead")}
          </Link>
        </Button>
      </div>

      {taskOpen ? (
        <TaskDialog
          open={taskOpen}
          onOpenChange={(o) => {
            setTaskOpen(o);
            if (!o) onChanged();
          }}
          leadId={lead.id}
          assignees={f.assignees}
        />
      ) : null}
      {visitOpen ? (
        <VisitDialog
          open={visitOpen}
          onOpenChange={(o) => {
            setVisitOpen(o);
            if (!o) onChanged();
          }}
          leadId={lead.id}
          projects={f.projects}
          agents={f.assignees}
          templates={f.templates}
          canConfirm={f.can.work && f.whatsapp.consent && f.whatsapp.mode !== "off"}
        />
      ) : null}
    </div>
  );
}
