"use client";
import {
  ArrowDownRight,
  ArrowUpRight,
  BadgePercent,
  CheckCircle2,
  Home,
  Megaphone,
  Send,
  TrendingUp,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { sendPriceAlertAction } from "@/server/actions/price-news";
import type { PriceNewsData, ProjectNewsData } from "@/server/queries/price-news";
import { formatDate, formatINR } from "@/lib/format";
import { HEADLINE_MAX, MAX_ALERT_BUYERS, pctChange, type PriceAlertKind } from "@/lib/price-news";
import { cn } from "@/lib/cn";

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

// ---- List ------------------------------------------------------------------------------------------

type News = PriceNewsData["news"][number];

function NewsCard({ n, canTell }: { n: News; canTell: boolean }) {
  const t = useTranslations("priceNews");
  return (
    <li
      className="glass-shine flex flex-col gap-3 rounded-[var(--radius-card)] p-4 sm:p-5"
      data-testid="price-news-item"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link
            href={`/inventory/projects/${n.projectId}`}
            className="tap-area text-brand-900 text-[17px] font-semibold tracking-tight hover:underline"
          >
            {n.name}
          </Link>
          <p className="text-ink-muted text-[13px]">
            {n.locality} · {t("changedOn", { date: formatDate(n.lastAt) })}
          </p>
        </div>
        {n.lastAlert ? (
          <StatusChip tone={n.told ? "emerald" : "amber"}>
            {t("told", {
              n: n.lastAlert.sent,
              date: formatDate(n.lastAlert.at),
              by: n.lastAlert.by ?? "none",
            })}
          </StatusChip>
        ) : (
          <StatusChip tone="amber">{t("notTold")}</StatusChip>
        )}
      </div>
      <div className="flex flex-wrap gap-2 text-[13px]">
        {n.down ? (
          <StatusChip tone="emerald">
            <ArrowDownRight className="size-4" aria-hidden />
            {t("down", { n: n.down })}
            {n.downPct !== null ? ` · ${t("pct", { pct: signed(n.downPct) })}` : null}
          </StatusChip>
        ) : null}
        {n.up ? (
          <StatusChip tone="amber">
            <ArrowUpRight className="size-4" aria-hidden />
            {t("up", { n: n.up })}
            {n.upPct !== null ? ` · ${t("pct", { pct: signed(n.upPct) })}` : null}
          </StatusChip>
        ) : null}
        {n.added ? (
          <StatusChip tone="sky">
            <Home className="size-4" aria-hidden />
            {t("added", { n: n.added })}
          </StatusChip>
        ) : null}
      </div>
      <div>
        <Link
          href={`/inventory/price-news/${n.projectId}`}
          className="press bg-brand-900 hover:bg-brand-800 focus-visible:ring-brand-600 inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[14px] font-medium text-white focus-visible:ring-2 focus-visible:outline-none"
          data-testid="price-news-tell"
        >
          <Megaphone className="size-4" aria-hidden /> {canTell ? t("tell") : t("open")}
        </Link>
      </div>
    </li>
  );
}

export function PriceNewsList({ data }: { data: PriceNewsData }) {
  const t = useTranslations("priceNews");
  if (!data.news.length)
    return (
      <div className="glass-shine text-ink-soft rounded-[var(--radius-card)] p-6 text-[15px]">
        {t("empty")}
      </div>
    );
  return (
    <ul className="grid gap-3 lg:grid-cols-2" data-testid="price-news-list">
      {data.news.map((n) => (
        <NewsCard key={n.projectId} n={n} canTell={data.can.tell} />
      ))}
    </ul>
  );
}

// ---- One project: tell buyers ----------------------------------------------------------------------

const KIND_ICON = {
  price_down: ArrowDownRight,
  new_units: Home,
  rise_coming: TrendingUp,
  price_up: ArrowUpRight,
} as const;

type Unit = ProjectNewsData["units"]["price_down"][number];

function HomesList({ kind, units }: { kind: PriceAlertKind; units: Unit[] }) {
  const t = useTranslations("priceNews");
  if (kind === "rise_coming" || !units.length) return null;
  const shown = units.slice(0, 8);
  return (
    <div className="glass-inset rounded-2xl p-4">
      <p className="text-ink mb-2 text-[13px] font-medium">{t("homes")}</p>
      <ul className="flex flex-wrap gap-2 text-[13px]" data-testid="price-news-homes">
        {shown.map((u) => (
          <li key={u.id} className="text-ink-soft rounded-full bg-white/70 px-3 py-1">
            <span className="text-ink font-medium">{u.label}</span>{" "}
            {u.oldPaise !== null && u.newPaise !== null
              ? `${formatINR(u.oldPaise)} → ${formatINR(u.newPaise)} (${signed(pctChange(u.oldPaise, u.newPaise))}%)`
              : u.newPaise !== null
                ? formatINR(u.newPaise)
                : null}
          </li>
        ))}
        {units.length > shown.length ? (
          <li className="text-ink-muted px-1 py-1">
            {t("homesMore", { n: units.length - shown.length })}
          </li>
        ) : null}
      </ul>
    </div>
  );
}

export function TellBuyers({ data }: { data: ProjectNewsData }) {
  const t = useTranslations("priceNews");
  const { run, pending, error, fieldErr } = useRun();
  const kind = data.kind;
  const units = kind === "rise_coming" ? [] : data.units[kind];
  const [date, setDate] = useState("");
  const [edited, setEdited] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState(data.templates[0]?.id ?? "");
  const [sel, setSel] = useState<Set<string>>(
    () =>
      new Set(
        data.buyers
          .filter((b) => b.canMessage && !b.toldAt)
          .slice(0, MAX_ALERT_BUYERS)
          .map((b) => b.leadId),
      ),
  );
  const [done, setDone] = useState<{ sent: number; skipped: number } | null>(null);
  const fallback =
    kind === "rise_coming"
      ? date
        ? t("defaults.rise_coming", { project: data.project.name, date: formatDate(date) })
        : ""
      : t(`defaults.${kind}`, { project: data.project.name, n: units.length });
  const headline = (edited ?? fallback).slice(0, HEADLINE_MAX);
  const reachable = data.buyers.filter((b) => b.canMessage && !b.toldAt);
  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else if (n.size < MAX_ALERT_BUYERS) n.add(id);
      return n;
    });
  const send = () =>
    run(
      async () => {
        const r = await sendPriceAlertAction({
          projectId: data.project.id,
          kind,
          headline,
          effectiveOn: kind === "rise_coming" ? date || null : null,
          templateId,
          leadIds: [...sel],
        });
        if (r.ok) setDone(r.data);
        return r;
      },
      () => {
        setSel(new Set());
        setEdited(null);
      },
    );

  return (
    <div className="space-y-5">
      <nav className="flex flex-wrap gap-2" aria-label={t("title")}>
        {data.kinds.map((k) => {
          const Icon = KIND_ICON[k];
          return (
            <Link
              key={k}
              href={`/inventory/price-news/${data.project.id}?kind=${k}`}
              aria-current={k === kind ? "page" : undefined}
              data-testid={`price-kind-${k}`}
              className={cn(
                "focus-visible:ring-brand-600 inline-flex h-10 items-center gap-2 rounded-full px-4 text-[14px] font-medium focus-visible:ring-2 focus-visible:outline-none",
                k === kind
                  ? "bg-brand-900 text-white"
                  : "glass-inset text-ink-soft hover:text-brand-900",
              )}
            >
              <Icon className="size-4" aria-hidden /> {t(`kinds.${k}`)}
            </Link>
          );
        })}
      </nav>
      <p className="text-ink-soft text-[14px]">{t(`kindHelp.${kind}`)}</p>
      <HomesList kind={kind} units={units} />

      {done ? (
        <Alert tone="success">
          <span data-testid="price-news-sent">
            <CheckCircle2 className="mr-1 inline size-4" aria-hidden />
            {t("sent", done)}
          </span>
        </Alert>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}

      {!data.can.tell ? (
        <Alert tone="info">{t("noAccess")}</Alert>
      ) : (
        <div className="glass-shine space-y-4 rounded-[var(--radius-card)] p-4 sm:p-5">
          {kind === "rise_coming" ? (
            <Field label={t("effectiveOn")} htmlFor="pn-date" error={fieldErr("effectiveOn")}>
              <Input
                id="pn-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                data-testid="price-news-date"
              />
            </Field>
          ) : null}
          <Field
            label={t("headline")}
            htmlFor="pn-headline"
            hint={t("headlineHint")}
            error={fieldErr("headline")}
          >
            <Input
              id="pn-headline"
              value={headline}
              maxLength={HEADLINE_MAX}
              onChange={(e) => setEdited(e.target.value)}
              data-testid="price-news-headline"
            />
          </Field>
          {data.templates.length ? (
            <Field label={t("template")} htmlFor="pn-template" error={fieldErr("templateId")}>
              <Select
                id="pn-template"
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
              >
                {data.templates.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <Alert tone="info">{t("noTemplates")}</Alert>
          )}
          <p className="text-ink-muted text-[12px]">
            <BadgePercent className="mr-1 inline size-4" aria-hidden />
            {t("consentNote")}
            {data.whatsappMode !== "cloud" ? ` ${t("demoMode")}` : null}
          </p>

          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-ink text-[15px] font-semibold">
                {t("buyers", { n: data.buyers.length })}
              </p>
              {data.buyers.length ? (
                <div className="flex gap-2">
                  <Button
                    variant="ghost"
                    onClick={() =>
                      setSel(new Set(reachable.slice(0, MAX_ALERT_BUYERS).map((b) => b.leadId)))
                    }
                  >
                    {t("selectAll")}
                  </Button>
                  <Button variant="ghost" onClick={() => setSel(new Set())}>
                    {t("clear")}
                  </Button>
                </div>
              ) : null}
            </div>
            {!data.buyers.length ? (
              <p className="text-ink-muted text-[14px]">{t("noBuyers")}</p>
            ) : (
              <ul className="divide-y divide-gray-200" data-testid="price-news-buyers">
                {data.buyers.map((b) => {
                  const ok = b.canMessage && !b.toldAt;
                  const id = `pn-b-${b.leadId}`;
                  return (
                    <li
                      key={b.leadId}
                      className="flex min-h-12 items-center gap-3 py-2"
                      data-testid="price-news-buyer"
                    >
                      <input
                        id={id}
                        type="checkbox"
                        className="accent-brand-900 focus-visible:ring-brand-600 size-5 rounded focus-visible:ring-2"
                        checked={sel.has(b.leadId)}
                        disabled={!ok}
                        onChange={() => toggle(b.leadId)}
                      />
                      <label htmlFor={id} className="min-w-0 flex-1">
                        <span className="text-ink block text-[15px] font-medium">{b.name}</span>
                        <span className="text-ink-muted block text-[12px]">
                          {[
                            t("fit", { score: b.score, unit: b.unitLabel }),
                            b.ownerName,
                            !b.canMessage
                              ? t("cantMessage")
                              : b.toldAt
                                ? t("toldAt", { date: formatDate(b.toldAt) })
                                : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </label>
                      <StatusChip tone={b.stageTone as ChipTone}>{b.stageName}</StatusChip>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <Button
            onClick={send}
            loading={pending}
            disabled={!sel.size || !templateId || !headline.trim()}
            data-testid="price-news-send"
          >
            <Send aria-hidden /> {t("send", { n: sel.size })}
          </Button>
        </div>
      )}

      {data.history.length ? (
        <div className="glass-inset rounded-2xl p-4">
          <p className="text-ink mb-2 text-[13px] font-medium">{t("history")}</p>
          <ul className="space-y-1.5 text-[13px]" data-testid="price-news-history">
            {data.history.map((h) => (
              <li key={h.id}>
                <span className="text-ink font-medium">{h.headline}</span>
                <span className="text-ink-muted block">
                  {t("historyItem", {
                    kind: t(`kinds.${h.kind}`),
                    sent: h.sent,
                    skipped: h.skipped,
                    date: formatDate(h.at),
                    by: h.by ?? "none",
                  })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

// ---- Today, unit history, design -------------------------------------------------------------------

export function PriceNewsTodayCard({ n }: { n: number }) {
  const t = useTranslations("priceNews");
  if (!n) return null;
  return (
    <Link
      href="/inventory/price-news"
      className="glass-shine focus-visible:ring-brand-600 flex items-center gap-3 rounded-[var(--radius-card)] p-4 transition-transform duration-200 hover:-translate-y-1.5 focus-visible:ring-2 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
      data-testid="price-news-today"
    >
      <span className="bg-brand-50 text-brand-700 grid size-10 place-items-center rounded-xl">
        <Megaphone className="size-5" aria-hidden />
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

export type PriceHistoryItem = {
  kind: "added" | "changed";
  oldPaise: bigint | null;
  newPaise: bigint | null;
  source: "edit" | "sheet" | "import";
  at: Date;
};

export function UnitPriceHistory({ items }: { items: PriceHistoryItem[] }) {
  const t = useTranslations("priceNews");
  if (!items.length) return null;
  return (
    <div
      className="glass-shine mb-6 rounded-[var(--radius-card)] p-5"
      data-testid="unit-price-history"
    >
      <p className="text-ink mb-2 text-[15px] font-semibold">{t("unitHistory")}</p>
      <ul className="space-y-1.5 text-[14px]">
        {items.map((h, i) => (
          <li key={i} className="flex flex-wrap justify-between gap-x-4">
            <span className="text-ink">
              {h.kind === "added"
                ? t("unitAdded", { price: h.newPaise !== null ? formatINR(h.newPaise) : "—" })
                : t("unitChanged", {
                    from: formatINR(h.oldPaise!),
                    to: formatINR(h.newPaise!),
                    pct: signed(pctChange(h.oldPaise!, h.newPaise!)),
                  })}
            </span>
            <span className="text-ink-muted text-[12px]">
              {formatDate(h.at)} · {t(`sources.${h.source}`)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** For /design: one made-up project with news. */
export function PriceNewsSample() {
  return (
    <ul className="grid gap-3 lg:grid-cols-2">
      <NewsCard
        canTell
        n={{
          projectId: "sample",
          name: "Sabarmati Skyline",
          locality: "Motera",
          up: 0,
          down: 4,
          added: 2,
          upPct: null,
          downPct: -4.5,
          lastAt: new Date("2026-12-18T06:00:00Z"),
          lastAlert: null,
          told: false,
        }}
      />
    </ul>
  );
}
