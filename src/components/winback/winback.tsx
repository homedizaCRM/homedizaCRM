"use client";
import {
  BellOff,
  CheckCircle2,
  History,
  MessageCircle,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { WhatsappDialog } from "@/components/followups/dialogs";
import { StatusChip } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";

import {
  checkInWinbackAction,
  dropWinbackAction,
  reopenWinbackAction,
  snoozeWinbackAction,
  winbackSettingsAction,
} from "@/server/actions/winback";
import { Switch } from "@/components/ui/switch";
import type { WinbackData } from "@/server/queries/winback";
import { formatDate, formatINR } from "@/lib/format";
import { LOST_REASONS, SNOOZE_DAYS, WINBACK_AFTER_DAYS, type LostReason } from "@/lib/winback";

type Item = WinbackData["items"][number];
type Done = { id: string; name: string; kind: "reopened" | "checked_in" | "snoozed" | "dropped" };

function Card({
  it,
  d,
  onDone,
}: {
  it: Item;
  d: Pick<WinbackData, "can" | "templates" | "whatsappMode">;
  onDone: (x: Done) => void;
}) {
  const t = useTranslations("winback");
  const { run, pending, error } = useRun();
  const [wa, setWa] = useState(false);
  const [snooze, setSnooze] = useState<(typeof SNOOZE_DAYS)[number]>(90);
  const done = (kind: Done["kind"]) => () => onDone({ id: it.id, name: it.name, kind });
  return (
    <li className="glass-shine rounded-[var(--radius-card)] p-4 sm:p-5" data-testid="winback-item">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link
            href={`/leads/${it.id}`}
            className="tap-area text-brand-900 text-[17px] font-semibold tracking-tight hover:underline"
          >
            {it.name}
          </Link>
          <p className="text-ink-muted mt-0.5 text-[13px]">
            {t("lostOn", { date: formatDate(it.lostAt), days: it.daysLost })}
            {it.ownerName ? ` · ${it.ownerName}` : ""}
          </p>
        </div>
        <StatusChip tone="rose">
          {it.reason ? t(`lost.reasons.${it.reason}`) : t("noReason")}
        </StatusChip>
      </div>
      {it.note ? <p className="text-ink-soft mt-2 text-[14px] italic">“{it.note}”</p> : null}
      {it.wanted.length ? (
        <p className="text-ink mt-2 text-[14px]">
          <span className="text-ink-muted">{t("wanted")} </span>
          {it.wanted.join(" · ")}
        </p>
      ) : null}

      <div className="glass-inset mt-3 rounded-2xl p-3" data-testid="winback-matches">
        {it.matches ? (
          <>
            <p className="text-ink text-[13px] font-medium">
              <Sparkles className="text-brand-600 mr-1 inline size-4" aria-hidden />
              {it.newMatches
                ? t("newMatches", { n: it.newMatches, all: it.matches })
                : t("matches", { n: it.matches })}
            </p>
            <ul className="mt-1.5 space-y-1">
              {it.topUnits.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center gap-2 text-[13px]">
                  <span className="text-ink-soft">{u.label}</span>
                  {u.pricePaise ? (
                    <span className="text-brand-900 font-semibold">{formatINR(u.pricePaise)}</span>
                  ) : null}
                  {u.isNew ? (
                    <span className="bg-brand-50 text-brand-700 rounded-full px-2 py-0.5 text-[11px] font-medium">
                      {t("new")}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            <Link
              href={`/leads/${it.id}`}
              className="tap-area text-brand-700 mt-1.5 inline-block text-[13px] font-medium hover:underline"
            >
              {t("seeMatches")}
            </Link>
          </>
        ) : (
          <p className="text-ink-muted text-[13px]">{t("noMatches")}</p>
        )}
      </div>

      {d.can.act ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            disabled={pending}
            onClick={() => run(() => reopenWinbackAction({ leadId: it.id }), done("reopened"))}
            data-testid="winback-reopen"
          >
            <RotateCcw aria-hidden />
            {t("reopen")}
          </Button>
          {it.canWhatsapp && d.templates.length ? (
            <Button
              variant="whatsapp"
              disabled={pending}
              onClick={() => setWa(true)}
              data-testid="winback-checkin"
            >
              <MessageCircle aria-hidden />
              {t("checkIn")}
            </Button>
          ) : null}
          <span className="flex items-center gap-1">
            <Select
              aria-label={t("snoozeFor")}
              value={snooze}
              onChange={(e) => setSnooze(Number(e.target.value) as typeof snooze)}
              className="h-10 w-auto"
            >
              {SNOOZE_DAYS.map((n) => (
                <option key={n} value={n}>
                  {t("days", { n })}
                </option>
              ))}
            </Select>
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() =>
                run(() => snoozeWinbackAction({ leadId: it.id, days: snooze }), done("snoozed"))
              }
              data-testid="winback-snooze"
            >
              <BellOff aria-hidden />
              {t("snooze")}
            </Button>
          </span>
          <Button
            variant="ghost"
            disabled={pending}
            onClick={() => run(() => dropWinbackAction({ leadId: it.id }), done("dropped"))}
            data-testid="winback-drop"
          >
            <X aria-hidden />
            {t("drop")}
          </Button>
        </div>
      ) : null}
      {!it.canWhatsapp && d.can.act ? (
        <p className="text-ink-muted mt-2 text-[12px]">{t("noConsent")}</p>
      ) : null}
      {error ? (
        <p className="mt-2 text-[13px] text-rose-700" role="alert">
          {error}
        </p>
      ) : null}
      {wa ? (
        <WhatsappDialog
          open={wa}
          onOpenChange={setWa}
          leadId={it.id}
          templates={d.templates}
          testMode={d.whatsappMode === "test"}
          preview={{ "lead.first_name": it.name.split(/\s+/)[0], "lead.name": it.name }}
          send={async (templateId, custom) => {
            const r = await checkInWinbackAction({ leadId: it.id, templateId, custom });
            if (r.ok) done("checked_in")();
            return r;
          }}
        />
      ) : null}
    </li>
  );
}

export function WinbackPanel({ data }: { data: WinbackData }) {
  const t = useTranslations("winback");
  const [done, setDone] = useState<Done[]>([]);
  const decided = new Set(done.map((x) => x.id));
  const items = data.items.filter((i) => !decided.has(i.id));
  const tally = data.tally;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3" data-testid="winback-tally">
        {[
          { k: "due", v: String(Math.max(0, data.total - done.length)) },
          { k: "reopened", v: String(tally.reopened) },
          {
            k: "booked",
            v: tally.booked ? `${tally.booked} · ${formatINR(tally.valuePaise)}` : "0",
          },
        ].map((x) => (
          <div key={x.k} className="glass-shine rounded-2xl p-3 sm:p-4">
            <p className="text-ink-muted text-[12px]">{t(`tally.${x.k}`, { fy: tally.fy })}</p>
            <p className="text-brand-900 text-[20px] font-semibold tabular-nums sm:text-[22px]">
              {x.v}
            </p>
          </div>
        ))}
      </div>
      <p className="text-ink-muted text-[13px]">
        {data.settings.enabled ? t("rule", { days: data.settings.afterDays }) : t("off")}
        {data.can.settings ? (
          <>
            {" "}
            <Link
              href="/settings#winback"
              className="tap-area text-brand-700 font-medium hover:underline"
            >
              {t("change")}
            </Link>
          </>
        ) : null}
      </p>
      {done.length ? (
        <ul className="space-y-2" role="status">
          {done.map((x) => (
            <li
              key={x.id}
              className="flex items-center gap-2 rounded-2xl bg-emerald-50 px-4 py-3 text-[14px] text-emerald-900"
              data-testid="winback-done"
            >
              <CheckCircle2 className="size-4 shrink-0" aria-hidden />
              {t(`done.${x.kind}`, { name: x.name })}
              {x.kind === "reopened" ? (
                <Link
                  href={`/leads/${x.id}`}
                  className="tap-area ml-auto font-medium underline-offset-2 hover:underline"
                >
                  {t("open")}
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {items.length ? (
        <ul className="space-y-4">
          {items.map((it) => (
            <Card key={it.id} it={it} d={data} onDone={(x) => setDone((p) => [x, ...p])} />
          ))}
        </ul>
      ) : (
        <div className="glass-shine text-ink-soft rounded-[var(--radius-card)] p-8 text-center text-[14px]">
          <History className="text-brand-600 mx-auto mb-2 size-8" aria-hidden />
          {t("empty")}
        </div>
      )}
    </div>
  );
}

/** Today: a short link when lost leads are worth another try. */
export function WinbackTodayCard({ n }: { n: number }) {
  const t = useTranslations("winback");
  if (!n) return null;
  return (
    <Link
      href="/leads/win-back"
      className="glass-shine focus-visible:ring-brand-600 flex items-center gap-3 rounded-[var(--radius-card)] p-4 transition-transform duration-200 hover:-translate-y-1.5 focus-visible:ring-2 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
      data-testid="winback-today"
    >
      <span className="bg-brand-50 text-brand-700 grid size-10 place-items-center rounded-xl">
        <RotateCcw className="size-5" aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="text-brand-900 block text-[15px] font-semibold">
          {t("today.title", { n })}
        </span>
        <span className="text-ink-muted block text-[13px]">{t("today.sub")}</span>
      </span>
    </Link>
  );
}

/** For /design: one made-up lost lead. */
export function WinbackSample() {
  return (
    <ul>
      <Card
        it={{
          id: "sample",
          name: "Rekha Iyer",
          lostAt: new Date("2026-09-10T06:00:00Z"),
          daysLost: 103,
          reason: "budget",
          note: "Liked Tower B but ₹1.2 Cr was too much",
          ownerName: "Pooja Trivedi",
          wanted: ["3 BHK", "₹90 L – 1.1 Cr", "Motera"],
          matches: 4,
          newMatches: 2,
          topUnits: [
            {
              id: "u1",
              label: "Sabarmati Skyline · B · 702",
              pricePaise: 10_400_000_00n,
              isNew: true,
            },
            {
              id: "u2",
              label: "Riverfront Greens · A · 1104",
              pricePaise: 9_800_000_00n,
              isNew: true,
            },
          ],
          canWhatsapp: true,
        }}
        d={{ can: { act: false, settings: false }, templates: [], whatsappMode: "test" }}
        onDone={() => undefined}
      />
    </ul>
  );
}

/** Settings: on/off, how long after a loss, and which reasons are not worth another try. */
export function WinbackSettingsCard({
  s,
  canEdit,
}: {
  s: { enabled: boolean; afterDays: number; skip: LostReason[] };
  canEdit: boolean;
}) {
  const t = useTranslations("winback.settings");
  const tr = useTranslations("winback.lost.reasons");
  const { run, pending, error } = useRun();
  const [v, setV] = useState(s);
  const [saved, setSaved] = useState(false);
  const save = (next: typeof v) => {
    setV(next);
    setSaved(false);
    run(
      () =>
        winbackSettingsAction({
          enabled: next.enabled,
          afterDays: next.afterDays as (typeof WINBACK_AFTER_DAYS)[number],
          skip: next.skip,
        }),
      () => setSaved(true),
    );
  };
  return (
    <section
      id="winback"
      className="glass-shine scroll-mt-24 rounded-[var(--radius-card)] p-5 sm:p-6"
      aria-labelledby="winback-title"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2
            id="winback-title"
            className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight"
          >
            <RotateCcw className="text-brand-600 size-5" aria-hidden />
            {t("title")}
          </h2>
          <p className="text-ink-soft mt-1 text-[14px]">{t("body")}</p>
        </div>
        <Switch
          checked={v.enabled}
          disabled={!canEdit || pending}
          onCheckedChange={(enabled) => save({ ...v, enabled })}
          aria-label={t("title")}
          className="mt-1.5"
          data-testid="winback-enabled"
        />
      </div>
      {v.enabled ? (
        <div className="mt-4 space-y-4">
          <label className="flex flex-wrap items-center gap-2 text-[14px]">
            <span className="text-ink-soft">{t("after")}</span>
            <Select
              value={v.afterDays}
              disabled={!canEdit || pending}
              onChange={(e) => save({ ...v, afterDays: Number(e.target.value) })}
              className="h-10 w-auto"
              data-testid="winback-days"
            >
              {WINBACK_AFTER_DAYS.map((n) => (
                <option key={n} value={n}>
                  {t("days", { n })}
                </option>
              ))}
            </Select>
          </label>
          <fieldset>
            <legend className="text-ink-soft mb-2 text-[14px]">{t("skip")}</legend>
            <div className="flex flex-wrap gap-2">
              {LOST_REASONS.map((r) => {
                const on = v.skip.includes(r);
                return (
                  <label
                    key={r}
                    className={`focus-within:ring-brand-600 flex min-h-10 cursor-pointer items-center gap-2 rounded-full border px-3 text-[13px] focus-within:ring-2 ${
                      on
                        ? "border-brand-600 bg-brand-50 text-brand-900"
                        : "border-line text-ink-soft bg-white/60"
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="accent-brand-700"
                      checked={on}
                      disabled={!canEdit || pending}
                      onChange={() =>
                        save({
                          ...v,
                          skip: on ? v.skip.filter((x) => x !== r) : [...v.skip, r],
                        })
                      }
                    />
                    {tr(r)}
                  </label>
                );
              })}
            </div>
          </fieldset>
        </div>
      ) : null}
      {saved ? (
        <p className="text-brand-700 mt-3 text-[13px]" role="status">
          {t("saved")}
        </p>
      ) : null}
      {error ? <p className="mt-2 text-[12px] text-rose-700">{error}</p> : null}
    </section>
  );
}
