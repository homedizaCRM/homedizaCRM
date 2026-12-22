"use client";
import { CalendarPlus, CalendarSync, Check, Copy, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import {
  calendarOptionsAction,
  makeCalendarLinkAction,
  setFirmCalendarAction,
  stopCalendarLinkAction,
} from "@/server/actions/calendar";
import type { MyCalendarData } from "@/server/queries/calendar";
import { CALENDAR_DETAILS, type CalendarDetails } from "@/lib/calendar";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/cn";

const webcal = (url: string) => url.replace(/^https?:\/\//, "webcal://");

/** The three calendar apps most agents use, each opened with the link already filled in. */
function appLinks(url: string) {
  return [
    {
      key: "google",
      href: `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal(url))}`,
    },
    {
      key: "outlook",
      href: `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(url)}&name=HomedizaCRM`,
    },
    { key: "apple", href: webcal(url) },
  ] as const;
}

/** "Add to my calendar" on the Visits page: the member's own private calendar link. */
export function CalendarLinkButton({ data }: { data: MyCalendarData }) {
  const t = useTranslations("calendar");
  const [open, setOpen] = useState(false);
  if (!data.firmOn) return null;
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)} data-testid="calendar-open">
        {data.feed ? <CalendarSync aria-hidden /> : <CalendarPlus aria-hidden />}
        {data.feed ? t("synced") : t("add")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={t("title")} description={t("body")}>
          <CalendarPanel key={data.feed?.url ?? "none"} data={data} />
        </DialogContent>
      </Dialog>
    </>
  );
}

export function CalendarPanel({ data }: { data: MyCalendarData }) {
  const t = useTranslations("calendar");
  const router = useRouter();
  const { run, pending, error } = useRun();
  const [copied, setCopied] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const feed = data.feed;
  const refresh = () => router.refresh();
  const [opts, setOpts] = useState({
    includeTasks: feed?.includeTasks ?? true,
    details: feed?.details ?? ("private" as CalendarDetails),
  });

  if (!feed)
    return (
      <div className="space-y-4">
        <ul className="text-ink-soft list-disc space-y-1 pl-5 text-[14px]">
          <li>{t("points.what")}</li>
          <li>{t("points.private")}</li>
          <li>{t("points.updates")}</li>
        </ul>
        <Button
          className="w-full"
          disabled={pending}
          onClick={() => run(() => makeCalendarLinkAction({}), refresh)}
          data-testid="calendar-make"
        >
          <CalendarPlus aria-hidden />
          {t("make")}
        </Button>
        {error ? <p className="text-[12px] text-rose-700">{error}</p> : null}
      </div>
    );

  const setOptions = (includeTasks: boolean, details: CalendarDetails) => {
    setOpts({ includeTasks, details });
    run(() => calendarOptionsAction({ includeTasks, details }), refresh);
  };

  return (
    <div className="space-y-5">
      <div>
        <p className="text-ink mb-2 text-[13px] font-medium">{t("addTo")}</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {appLinks(feed.url).map((a) => (
            <a
              key={a.key}
              href={a.href}
              target="_blank"
              rel="noopener noreferrer"
              className="glass-inset text-brand-900 hover:bg-brand-50 focus-visible:ring-brand-600 flex min-h-10 items-center justify-center rounded-xl px-3 text-[14px] font-medium focus-visible:ring-2 focus-visible:outline-none"
              data-testid={`calendar-app-${a.key}`}
            >
              {t(`apps.${a.key}`)}
            </a>
          ))}
        </div>
      </div>

      <div>
        <label htmlFor="calendar-url" className="text-ink mb-2 block text-[13px] font-medium">
          {t("orCopy")}
        </label>
        <div className="flex gap-2">
          <input
            id="calendar-url"
            readOnly
            value={feed.url}
            onFocus={(e) => e.currentTarget.select()}
            className="glass-inset text-ink-soft h-10 min-w-0 flex-1 rounded-xl px-3 font-mono text-[12px]"
            data-testid="calendar-url"
          />
          <Button
            variant="outline"
            onClick={async () => {
              await navigator.clipboard?.writeText(feed.url).catch(() => undefined);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
            aria-label={t("copy")}
          >
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            <span className="hidden sm:inline">{copied ? t("copied") : t("copy")}</span>
          </Button>
        </div>
        <p className="text-ink-muted mt-1.5 text-[12px]">{t("secret")}</p>
      </div>

      <div className="border-line space-y-3 border-t pt-4">
        <label className="flex min-h-10 cursor-pointer items-center justify-between gap-3 text-[14px]">
          <span>{t("includeTasks")}</span>
          <Switch
            checked={opts.includeTasks}
            disabled={pending}
            onCheckedChange={(v) => setOptions(v, opts.details)}
            aria-label={t("includeTasks")}
            data-testid="calendar-tasks"
          />
        </label>
        <fieldset>
          <legend className="text-ink mb-2 text-[13px] font-medium">{t("detailsTitle")}</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {CALENDAR_DETAILS.map((d) => (
              <label
                key={d}
                className={cn(
                  "glass-inset flex min-h-10 cursor-pointer items-start gap-2 rounded-xl p-3 text-[13px]",
                  opts.details === d && "ring-brand-600 ring-2",
                )}
              >
                <input
                  type="radio"
                  name="calendar-details"
                  value={d}
                  checked={opts.details === d}
                  disabled={pending}
                  onChange={() => setOptions(opts.includeTasks, d)}
                  className="accent-brand-700 mt-0.5"
                  data-testid={`calendar-details-${d}`}
                />
                <span>
                  <span className="text-ink block font-medium">{t(`details.${d}.title`)}</span>
                  <span className="text-ink-muted">{t(`details.${d}.body`)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <div className="border-line flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <p className="text-ink-muted text-[12px]" data-testid="calendar-last">
          {feed.lastFetchedAt
            ? t("lastFetched", { when: formatDateTime(feed.lastFetchedAt) })
            : t("notFetched")}
        </p>
        <div className="flex flex-wrap gap-2">
          {confirmReset ? (
            <Button
              variant="danger"
              disabled={pending}
              onClick={() =>
                run(
                  () => makeCalendarLinkAction({}),
                  () => {
                    setConfirmReset(false);
                    refresh();
                  },
                )
              }
              data-testid="calendar-reset-confirm"
            >
              <RefreshCw aria-hidden />
              {t("resetConfirm")}
            </Button>
          ) : (
            <Button
              variant="ghost"
              onClick={() => setConfirmReset(true)}
              data-testid="calendar-reset"
            >
              <RefreshCw aria-hidden />
              {t("reset")}
            </Button>
          )}
          <Button
            variant="ghost"
            disabled={pending}
            onClick={() => run(() => stopCalendarLinkAction({}), refresh)}
            data-testid="calendar-stop"
          >
            {t("stop")}
          </Button>
        </div>
      </div>
      {confirmReset ? <p className="text-[12px] text-amber-800">{t("resetNote")}</p> : null}
      {error ? <p className="text-[12px] text-rose-700">{error}</p> : null}
    </div>
  );
}

/** Settings: the firm's switch for calendar links. */
export function FirmCalendarSwitch({ on, canEdit }: { on: boolean; canEdit: boolean }) {
  const t = useTranslations("calendar");
  const { run, pending, error } = useRun();
  const [value, setValue] = useState(on);
  return (
    <section
      className="glass-shine rounded-[var(--radius-card)] p-5 sm:p-6"
      aria-labelledby="firm-calendar"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2
            id="firm-calendar"
            className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight"
          >
            <CalendarSync className="text-brand-600 size-5" aria-hidden />
            {t("firmTitle")}
          </h2>
          <p className="text-ink-soft mt-1 text-[14px]">{t("firmBody")}</p>
        </div>
        <Switch
          checked={value}
          disabled={!canEdit || pending}
          onCheckedChange={(v) => {
            setValue(v);
            run(() => setFirmCalendarAction({ enabled: v }));
          }}
          aria-label={t("firmTitle")}
          className="mt-1.5"
          data-testid="firm-calendar"
        />
      </div>
      {error ? <p className="mt-2 text-[12px] text-rose-700">{error}</p> : null}
    </section>
  );
}

/** The calendar panel with a made-up link, for the /design page. */
export function CalendarSample() {
  return (
    <div className="glass-shine max-w-lg rounded-[var(--radius-card)] p-6">
      <CalendarPanel
        data={{
          firmOn: true,
          feed: {
            url: "https://crm.example.com/api/calendar/sample.not-a-real-link",
            includeTasks: true,
            details: "private",
            lastFetchedAt: new Date("2026-12-22T04:10:00Z"),
            fetchCount: 12,
          },
        }}
      />
    </div>
  );
}
