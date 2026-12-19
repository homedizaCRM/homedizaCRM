"use client";
import { Download, ExternalLink, Plus, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import {
  createDataRequestAction,
  eraseDataRequestAction,
  resolveDataRequestAction,
} from "@/server/actions/data-requests";
import { cn } from "@/lib/cn";
import {
  DATA_REQUEST_CHANNELS,
  DATA_REQUEST_KINDS,
  type DataRequestChannel,
  type DataRequestKind,
  type DataRequestStatus,
} from "@/lib/data-requests";
import { formatDate } from "@/lib/format";

export type DataRequestItem = {
  id: string;
  kind: DataRequestKind;
  channel: DataRequestChannel;
  status: DataRequestStatus;
  receivedOn: string;
  dueOn: string;
  details: string | null;
  resolution: string | null;
  resolvedAt: Date | null;
  contactId: string | null;
  contactName: string | null;
  erased: boolean;
  leadId: string | null;
  createdByName: string | null;
};

const STATUS_TONE: Record<DataRequestStatus, ChipTone> = {
  open: "sky",
  done: "emerald",
  rejected: "neutral",
};

function NewRequest({
  today,
  leadId,
  autoOpen,
}: {
  today: string;
  leadId?: string;
  autoOpen?: boolean;
}) {
  const t = useTranslations("dataRequests");
  const tc = useTranslations("common");
  const { run, pending, error, fieldErr } = useRun();
  const [open, setOpen] = useState(Boolean(autoOpen));
  const [kind, setKind] = useState<DataRequestKind>("access");
  const [channel, setChannel] = useState<DataRequestChannel>("email");
  const [receivedOn, setReceivedOn] = useState(today);
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [details, setDetails] = useState("");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus aria-hidden /> {t("new")}
        </Button>
      </DialogTrigger>
      <DialogContent title={t("newTitle")} description={t("newBody")} closeLabel={tc("close")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                createDataRequestAction({
                  kind,
                  channel,
                  receivedOn,
                  ...(leadId ? { leadId } : {}),
                  ...(!leadId && phone ? { phone } : {}),
                  ...(!leadId && email ? { email } : {}),
                  ...(details ? { details } : {}),
                }),
              () => setOpen(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("kind")} htmlFor="dr-kind">
              <Select
                id="dr-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as DataRequestKind)}
              >
                {DATA_REQUEST_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`kinds.${k}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("channel")} htmlFor="dr-channel">
              <Select
                id="dr-channel"
                value={channel}
                onChange={(e) => setChannel(e.target.value as DataRequestChannel)}
              >
                {DATA_REQUEST_CHANNELS.map((k) => (
                  <option key={k} value={k}>
                    {t(`channels.${k}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label={t("receivedOn")} htmlFor="dr-received" error={fieldErr("receivedOn")}>
            <Input
              id="dr-received"
              type="date"
              max={today}
              value={receivedOn}
              onChange={(e) => setReceivedOn(e.target.value)}
              required
            />
          </Field>
          {leadId ? (
            <p className="text-ink-soft text-[13px]">{t("fromLead")}</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label={t("phone")}
                htmlFor="dr-phone"
                error={fieldErr("phone")}
                hint={t("phoneHint")}
              >
                <Input
                  id="dr-phone"
                  inputMode="tel"
                  autoComplete="off"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </Field>
              <Field label={t("email")} htmlFor="dr-email" error={fieldErr("email")}>
                <Input
                  id="dr-email"
                  type="email"
                  autoComplete="off"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </Field>
            </div>
          )}
          <Field
            label={t("details")}
            htmlFor="dr-details"
            hint={t("detailsHint")}
            error={fieldErr("details")}
          >
            <Textarea
              id="dr-details"
              rows={3}
              maxLength={1000}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
            />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>
              {t("record")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ResolveButton({ r, status }: { r: DataRequestItem; status: "done" | "rejected" }) {
  const t = useTranslations("dataRequests");
  const tc = useTranslations("common");
  const { run, pending, error, fieldErr } = useRun();
  const [open, setOpen] = useState(false);
  const [resolution, setResolution] = useState("");
  const label = status === "done" ? t("markDone") : t("reject");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={status === "done" ? "secondary" : "ghost"} size="sm">
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent title={label} closeLabel={tc("close")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => resolveDataRequestAction({ id: r.id, status, resolution }),
              () => setOpen(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field
            label={status === "done" ? t("whatDone") : t("whyRejected")}
            htmlFor={`dr-res-${r.id}-${status}`}
            error={fieldErr("resolution")}
          >
            <Textarea
              id={`dr-res-${r.id}-${status}`}
              rows={3}
              maxLength={1000}
              required
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
            />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>
              {tc("save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EraseButton({ r }: { r: DataRequestItem }) {
  const t = useTranslations("dataRequests");
  const tc = useTranslations("common");
  const { run, pending, error, fieldErr } = useRun();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="danger" size="sm">
          <ShieldAlert aria-hidden /> {t("erase")}
        </Button>
      </DialogTrigger>
      <DialogContent
        title={t("eraseTitle", { name: r.contactName ?? "" })}
        closeLabel={tc("close")}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => eraseDataRequestAction({ id: r.id, confirm: "ERASE" }),
              () => setOpen(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <ul className="text-ink-soft list-disc space-y-1 pl-5 text-[14px]">
            <li>{t("eraseWhat1")}</li>
            <li>{t("eraseWhat2")}</li>
            <li>{t("eraseWhat3")}</li>
          </ul>
          <Field label={t("eraseConfirm")} htmlFor={`dr-erase-${r.id}`} error={fieldErr("confirm")}>
            <Input
              id={`dr-erase-${r.id}`}
              autoComplete="off"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" variant="danger" disabled={pending || confirm.trim() !== "ERASE"}>
              {t("eraseNow")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DataRequestsPanel({
  rows,
  today,
  leadId,
}: {
  rows: DataRequestItem[];
  today: string;
  /** Set when opened from a lead: the new-request dialog opens for that lead's person. */
  leadId?: string;
}) {
  const t = useTranslations("dataRequests");
  const open = rows.filter((r) => r.status === "open");
  return (
    <section aria-labelledby="dr-title" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-2xl">
          <h2 id="dr-title" className="text-brand-900 text-xl font-semibold tracking-tight">
            {t("title")}
          </h2>
          <p className="text-ink-muted text-[13px]">{t("body")}</p>
        </div>
        <NewRequest
          key={leadId ?? "new"}
          today={today}
          leadId={leadId}
          autoOpen={Boolean(leadId)}
        />
      </div>
      {!rows.length ? (
        <Card className="p-6 text-[14px]">{t("empty")}</Card>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => {
            const overdue = r.status === "open" && r.dueOn < today;
            return (
              <li key={r.id}>
                <Card className="flex flex-col gap-3 p-5 lg:flex-row lg:items-center">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-brand-900 font-semibold">{t(`kinds.${r.kind}`)}</span>
                      <StatusChip tone={STATUS_TONE[r.status]}>
                        {t(`statuses.${r.status}`)}
                      </StatusChip>
                      {overdue ? <StatusChip tone="rose">{t("overdue")}</StatusChip> : null}
                    </div>
                    <p className="text-ink text-[14px]">
                      {r.contactName
                        ? r.erased
                          ? t("personErased")
                          : r.contactName
                        : t("noMatch")}
                    </p>
                    <p className="text-ink-muted text-[12px]">
                      {t("meta", {
                        channel: t(`channels.${r.channel}`),
                        received: formatDate(r.receivedOn),
                        due: formatDate(r.dueOn),
                      })}
                      {r.createdByName ? ` · ${r.createdByName}` : ""}
                    </p>
                    {r.details ? <p className="text-ink-soft text-[13px]">{r.details}</p> : null}
                    {r.resolution ? (
                      <p className="text-ink-soft text-[13px]">
                        <span className="font-medium">{t("outcome")}: </span>
                        {r.resolution}
                      </p>
                    ) : null}
                  </div>
                  {r.status === "open" ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {r.leadId && !r.erased ? (
                        <Link
                          href={`/leads/${r.leadId}`}
                          className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
                        >
                          <ExternalLink aria-hidden /> {t("openLead")}
                        </Link>
                      ) : null}
                      {r.kind === "access" && r.contactId ? (
                        <a
                          href={`/api/data-requests/${r.id}/report`}
                          download
                          className={cn(buttonVariants({ variant: "secondary", size: "sm" }))}
                        >
                          <Download aria-hidden /> {t("report")}
                        </a>
                      ) : null}
                      {r.kind === "erasure" && r.contactId && !r.erased ? (
                        <EraseButton r={r} />
                      ) : null}
                      {r.kind !== "erasure" || !r.contactId ? (
                        <ResolveButton r={r} status="done" />
                      ) : null}
                      <ResolveButton r={r} status="rejected" />
                    </div>
                  ) : null}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      {open.length ? (
        <p className="text-ink-muted text-[12px]">{t("openCount", { n: open.length })}</p>
      ) : null}
    </section>
  );
}
