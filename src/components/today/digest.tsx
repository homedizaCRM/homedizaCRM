"use client";
import { CalendarCheck2, Flame, IndianRupee, Mail, MailX, Snowflake, Timer } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { setFirmDigestAction, setMyDigestAction } from "@/server/actions/digest";
import type { MyDigestData } from "@/server/queries/digest";
import { QUIET_DAYS, type DigestCounts } from "@/lib/digest";
import { formatDateTime, formatINR } from "@/lib/format";
import { cn } from "@/lib/cn";

type Item = {
  key: string;
  n: number;
  href: string;
  icon: typeof Flame;
  tone: string;
};

function items(c: DigestCounts): Item[] {
  return [
    {
      key: "waiting",
      n: c.waiting,
      href: "/leads?view=waiting",
      icon: Timer,
      tone: "text-sky-700 bg-sky-50",
    },
    {
      key: "hotQuiet",
      n: c.hotQuiet,
      href: "/leads?band=hot&idle=3",
      icon: Flame,
      tone: "text-orange-700 bg-orange-50",
    },
    {
      key: "wentCold",
      n: c.wentCold,
      href: "/leads",
      icon: Snowflake,
      tone: "text-sky-700 bg-sky-50",
    },
    {
      key: "paymentsDue",
      n: c.paymentsDue,
      href: "/bookings",
      icon: IndianRupee,
      tone: "text-amber-700 bg-amber-50",
    },
    {
      key: "paymentsOverdue",
      n: c.paymentsOverdue,
      href: "/bookings",
      icon: IndianRupee,
      tone: "text-rose-700 bg-rose-50",
    },
  ];
}

/** M32: the morning digest on Today: what needs attention, the team's yesterday, the email switch. */
export function DigestCard({ d }: { d: MyDigestData }) {
  const t = useTranslations("digest");
  const { run, pending, error } = useRun();
  const [email, setEmail] = useState(d.email);
  const [preview, setPreview] = useState(false);
  const attention = items(d.counts).filter((i) => i.n > 0);
  const team = d.counts.team;
  return (
    <section
      className="glass-shine rounded-[var(--radius-card)] p-5 sm:p-6"
      aria-labelledby="digest-title"
      data-testid="digest"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="digest-title" className="text-brand-900 text-xl font-semibold tracking-tight">
            {t("title")}
          </h2>
          <p className="text-ink-muted text-[13px]">{t("subtitle")}</p>
        </div>
        <Button variant="secondary" onClick={() => setPreview(true)} data-testid="digest-preview">
          <Mail className="size-4" aria-hidden />
          {t("preview")}
        </Button>
      </div>

      <div className="mt-4">
        <h3 className="text-ink-soft mb-2 text-[13px] font-medium">{t("attention")}</h3>
        {attention.length ? (
          <ul className="flex flex-wrap gap-2">
            {attention.map((i) => (
              <li key={i.key}>
                <Link
                  href={i.href}
                  className={cn(
                    "focus-visible:ring-brand-600 inline-flex min-h-10 items-center gap-2 rounded-full px-3.5 text-[13px] font-medium transition-transform duration-200 focus-visible:ring-2 focus-visible:outline-none active:scale-[0.98]",
                    i.tone,
                  )}
                  data-testid={`digest-${i.key}`}
                >
                  <i.icon className="size-4" aria-hidden />
                  {t(`items.${i.key}`, { n: i.n, days: QUIET_DAYS })}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-muted text-[14px]">{t("allClear")}</p>
        )}
      </div>

      {team ? (
        <div className="mt-5" data-testid="digest-team">
          <h3 className="text-ink-soft mb-2 text-[13px] font-medium">{t("teamYesterday")}</h3>
          <dl className="grid grid-cols-3 gap-2 lg:grid-cols-6">
            {(
              [
                ["newLeads", team.newLeads],
                ["visitsDone", team.visitsDone],
                ["noShows", team.noShows],
                ["bookings", team.bookings],
                ["visitsToday", team.visitsToday],
                ["overdueTasks", team.overdueTasks],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="glass-inset rounded-2xl px-2.5 py-2 sm:px-3 sm:py-2.5">
                <dt className="text-ink-soft text-[12px] leading-tight">{t(`team.${k}`)}</dt>
                <dd className="text-brand-900 text-[22px] font-semibold tabular-nums">
                  {v}
                  {k === "bookings" && team.bookings ? (
                    <span className="text-ink-muted ml-1.5 block text-[12px] font-medium sm:inline">
                      {formatINR(BigInt(team.bookingValuePaise))}
                    </span>
                  ) : null}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}

      <div className="border-line mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <label className="flex min-h-10 cursor-pointer items-center gap-3 text-[14px]">
          <Switch
            checked={email && d.firmOn}
            disabled={pending || !d.firmOn}
            onCheckedChange={(v) => {
              setEmail(v);
              run(() => setMyDigestAction({ email: v }));
            }}
            aria-label={t("emailMe")}
            data-testid="digest-email"
          />
          <span className="inline-flex items-center gap-1.5">
            {email && d.firmOn ? (
              <Mail className="text-brand-700 size-4" aria-hidden />
            ) : (
              <MailX className="text-ink-muted size-4" aria-hidden />
            )}
            {t("emailMe")}
          </span>
        </label>
        <p className="text-ink-muted text-[12px]">
          {!d.firmOn
            ? t("firmOff")
            : d.lastSentAt
              ? t("lastSent", { when: formatDateTime(d.lastSentAt) })
              : t("notYet")}
        </p>
        {error ? <p className="w-full text-[12px] text-rose-700">{error}</p> : null}
      </div>

      <Dialog open={preview} onOpenChange={setPreview}>
        <DialogContent title={t("previewTitle")}>
          <div className="space-y-3">
            <p className="text-ink-soft text-[13px]">
              <span className="font-medium">{t("subject")}</span> {d.preview.subject}
            </p>
            <pre
              className="glass-inset text-ink rounded-2xl p-4 font-sans text-[14px] leading-relaxed whitespace-pre-wrap"
              data-testid="digest-email-text"
            >
              {d.preview.text}
            </pre>
            <p className="text-ink-muted text-[12px]">{t("previewNote")}</p>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** Settings: the firm's switch for everyone's morning email. */
export function FirmDigestSwitch({ on, canEdit }: { on: boolean; canEdit: boolean }) {
  const t = useTranslations("digest");
  const { run, pending, error } = useRun();
  const [value, setValue] = useState(on);
  return (
    <section
      className="glass-shine rounded-[var(--radius-card)] p-5 sm:p-6"
      aria-labelledby="firm-digest"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2
            id="firm-digest"
            className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight"
          >
            <CalendarCheck2 className="text-brand-600 size-5" aria-hidden />
            {t("firmTitle")}
          </h2>
          <p className="text-ink-soft mt-1 text-[14px]">{t("firmBody")}</p>
        </div>
        <Switch
          checked={value}
          disabled={!canEdit || pending}
          onCheckedChange={(v) => {
            setValue(v);
            run(() => setFirmDigestAction({ enabled: v }));
          }}
          aria-label={t("firmTitle")}
          className="mt-1.5"
          data-testid="firm-digest"
        />
      </div>
      {error ? <p className="mt-2 text-[12px] text-rose-700">{error}</p> : null}
    </section>
  );
}

/** The digest card with fictional numbers, for the /design page. */
export function DigestSample() {
  const counts: DigestCounts = {
    visits: 2,
    pickups: 1,
    tasksToday: 4,
    overdue: 1,
    waiting: 1,
    hotQuiet: 2,
    wentCold: 1,
    paymentsDue: 1,
    paymentsOverdue: 0,
    team: {
      newLeads: 6,
      visitsDone: 3,
      noShows: 1,
      bookings: 1,
      bookingValuePaise: "960000000",
      visitsToday: 5,
      overdueTasks: 2,
    },
  };
  return (
    <DigestCard
      d={{
        day: "2026-12-23",
        counts,
        firstVisit: null,
        empty: false,
        email: true,
        firmOn: true,
        lastSentAt: null,
        canFirm: false,
        preview: {
          subject: "Your day: 2 visits, 5 follow-ups · 23 Dec 2026",
          text: "Good morning. Here is your day at Sample Realty.\n\n• 2 site visits today, first at 11:00 am (Sample Heights), 1 pickup\n• 4 follow-ups due today\n\nOpen your day: https://crm.example.com/today",
        },
      }}
    />
  );
}
