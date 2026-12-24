"use client";
import { CheckCircle2, GitMerge, RefreshCw, X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import {
  dismissDuplicateAction,
  mergeDuplicateAction,
  scanDuplicatesAction,
} from "@/server/actions/duplicates";
import type { DuplicatesData } from "@/server/queries/duplicates";
import { cn } from "@/lib/cn";
import type { DuplicateReason } from "@/lib/duplicates";
import { formatDate, formatDateTime } from "@/lib/format";

type Pair = DuplicatesData["pairs"][number];
type Card = Pair["a"];

const REASON_TONE: Record<DuplicateReason, ChipTone> = {
  same_contact: "rose",
  phone: "amber",
  email: "amber",
  name: "sky",
};

function Side({
  c,
  pairId,
  keep,
  onKeep,
  suggested,
}: {
  c: Card;
  pairId: string;
  keep: boolean;
  onKeep: () => void;
  suggested: boolean;
}) {
  const t = useTranslations("duplicates");
  return (
    <label
      className={cn(
        "glass-inset block cursor-pointer rounded-2xl p-4 transition-shadow",
        keep && "ring-brand-600 ring-2",
      )}
      data-testid="dup-side"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="flex items-center gap-2">
          <input
            type="radio"
            name={`keep-${pairId}`}
            checked={keep}
            onChange={onKeep}
            className="accent-brand-700"
            aria-label={t("keepThis", { name: c.name })}
          />
          <Link
            href={`/leads/${c.id}`}
            className="tap-area text-brand-900 text-[15px] font-semibold hover:underline"
          >
            {c.name}
          </Link>
        </span>
        {suggested ? (
          <span className="text-brand-700 bg-brand-50 rounded-full px-2 py-0.5 text-[11px] font-medium">
            {t("suggested")}
          </span>
        ) : null}
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
        <dt className="text-ink-muted">{t("f.phone")}</dt>
        <dd className="text-ink tabular-nums">{c.phone ?? "–"}</dd>
        <dt className="text-ink-muted">{t("f.email")}</dt>
        <dd className="text-ink truncate">{c.email ?? "–"}</dd>
        <dt className="text-ink-muted">{t("f.stage")}</dt>
        <dd className="text-ink">{c.stageName}</dd>
        <dt className="text-ink-muted">{t("f.owner")}</dt>
        <dd className="text-ink">{c.ownerName ?? t("unassigned")}</dd>
        <dt className="text-ink-muted">{t("f.created")}</dt>
        <dd className="text-ink">{formatDate(c.createdAt)}</dd>
        <dt className="text-ink-muted">{t("f.last")}</dt>
        <dd className="text-ink">{formatDate(c.lastActivityAt)}</dd>
      </dl>
      <p className="text-ink-soft mt-2 text-[12px]">
        {t("history", {
          a: c.counts.activities,
          n: c.counts.notes,
          v: c.counts.visits,
          t: c.counts.tasks,
        })}
      </p>
    </label>
  );
}

type Done = { id: string; kind: "merged" | "dismissed"; name: string };

function PairCard({ p, onDone }: { p: Pair; onDone?: (d: Done) => void }) {
  const t = useTranslations("duplicates");
  const { run, pending, error } = useRun();
  const [keep, setKeep] = useState(p.suggestKeep);
  const other = keep === p.a.id ? p.b : p.a;
  const kept = keep === p.a.id ? p.a : p.b;
  const finish = (kind: Done["kind"]) => onDone?.({ id: p.id, kind, name: kept.name });
  return (
    <li className="glass-shine rounded-[var(--radius-card)] p-4 sm:p-5" data-testid="dup-pair">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <StatusChip tone={REASON_TONE[p.reason]}>{t(`reason.${p.reason}`)}</StatusChip>
        <span className="text-ink-muted text-[12px]">{t(`why.${p.reason}`)}</span>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Side
          c={p.a}
          pairId={p.id}
          keep={keep === p.a.id}
          onKeep={() => setKeep(p.a.id)}
          suggested={p.suggestKeep === p.a.id}
        />
        <Side
          c={p.b}
          pairId={p.id}
          keep={keep === p.b.id}
          onKeep={() => setKeep(p.b.id)}
          suggested={p.suggestKeep === p.b.id}
        />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button
          disabled={pending}
          onClick={() =>
            run(
              () => mergeDuplicateAction({ pairId: p.id, keepLeadId: keep }),
              () => finish("merged"),
            )
          }
          data-testid="dup-merge"
        >
          <GitMerge aria-hidden />
          {t("merge", { name: kept.name })}
        </Button>
        <Button
          variant="ghost"
          disabled={pending}
          onClick={() =>
            run(
              () => dismissDuplicateAction({ pairId: p.id }),
              () => finish("dismissed"),
            )
          }
          data-testid="dup-dismiss"
        >
          <X aria-hidden />
          {t("dismiss")}
        </Button>
        <p className="text-ink-muted w-full text-[12px] sm:w-auto">
          {t("mergeNote", { name: other.name })}
        </p>
      </div>
      {error ? (
        <p className="mt-2 text-[13px] text-rose-700" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}

export function DuplicatesPanel({ data }: { data: DuplicatesData }) {
  const t = useTranslations("duplicates");
  const { run, pending } = useRun();
  // Kept here, not in the card: after a decision the refreshed list no longer has the pair.
  const [done, setDone] = useState<Done[]>([]);
  const decided = new Set(done.map((d) => d.id));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-ink-soft text-[14px]" data-testid="dup-summary">
          {data.total ? t("count", { n: data.total }) : t("none")}
          {data.lastScanAt ? (
            <span className="text-ink-muted ml-2 text-[12px]">
              {t("lastScan", { when: formatDateTime(data.lastScanAt) })}
            </span>
          ) : null}
        </p>
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() => run(() => scanDuplicatesAction({}))}
          data-testid="dup-scan"
        >
          <RefreshCw
            aria-hidden
            className={cn(pending && "animate-spin motion-reduce:animate-none")}
          />
          {t("scan")}
        </Button>
      </div>
      {done.length ? (
        <ul className="space-y-2" role="status">
          {done.map((d) => (
            <li
              key={d.id}
              className="flex items-center gap-2 rounded-2xl bg-emerald-50 px-4 py-3 text-[14px] text-emerald-900"
              data-testid="dup-done"
            >
              <CheckCircle2 className="size-4 shrink-0" aria-hidden />
              {d.kind === "merged" ? t("merged", { name: d.name }) : t("dismissed")}
            </li>
          ))}
        </ul>
      ) : null}
      {data.pairs.some((p) => !decided.has(p.id)) ? (
        <ul className="space-y-4">
          {data.pairs
            .filter((p) => !decided.has(p.id))
            .map((p) => (
              <PairCard key={p.id} p={p} onDone={(d) => setDone((x) => [d, ...x])} />
            ))}
        </ul>
      ) : (
        <div className="glass-shine text-ink-soft rounded-[var(--radius-card)] p-8 text-center text-[14px]">
          <CheckCircle2 className="text-brand-600 mx-auto mb-2 size-8" aria-hidden />
          {t("clean")}
        </div>
      )}
    </div>
  );
}

/** For /design: one pair with made-up buyers. */
export function DuplicatesSample() {
  const base = {
    stageCategory: "open",
    source: "website",
    closed: false,
  };
  return (
    <ul>
      <PairCard
        p={{
          id: "d1",
          reason: "phone",
          suggestKeep: "a",
          a: {
            ...base,
            id: "a",
            name: "Kiran Joshi",
            phone: "98XXXXXX21",
            email: "k•••@example.com",
            stageName: "Site visit done",
            ownerName: "Pooja Trivedi",
            createdAt: new Date("2026-11-02T06:00:00Z"),
            lastActivityAt: new Date("2026-12-20T06:00:00Z"),
            counts: { notes: 3, activities: 14, visits: 1, tasks: 2 },
          },
          b: {
            ...base,
            id: "b",
            name: "K Joshi",
            phone: "98XXXXXX21",
            email: null,
            stageName: "New",
            ownerName: null,
            source: "99acres",
            createdAt: new Date("2026-12-19T06:00:00Z"),
            lastActivityAt: new Date("2026-12-19T06:00:00Z"),
            counts: { notes: 0, activities: 1, visits: 0, tasks: 0 },
          },
        }}
      />
    </ul>
  );
}
