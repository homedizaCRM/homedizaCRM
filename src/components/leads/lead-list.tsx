"use client";
import { ChevronLeft, ChevronRight, Search, SlidersHorizontal, Users } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { EmptyState } from "@/components/crm/blocks";
import type { ChipTone } from "@/components/crm/status-chip";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Alert, Avatar } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { reassignLeadsAction } from "@/server/actions/leads";
import type { LeadCapabilities, LeadListItem } from "@/server/queries/leads";
import { formatBhk, formatBudget, formatDate } from "@/lib/format";
import { LEAD_SOURCES } from "@/lib/lead-options";
import { LeadCard, OverdueChip, SlaChip, StageChip } from "./bits";
import { LeadRowActions } from "./lead-row-actions";
import { SmartLists, type SmartListItem } from "./smart-lists";
import { FOLLOWUP_FILTERS } from "@/lib/followup-options";
import { SCORE_BANDS } from "@/lib/lead-score";
import { ScoreChip } from "@/components/scores/score";
import { cn } from "@/lib/cn";

type Stage = { id: string; name: string; tone: ChipTone; category: string };
type Member = { userId: string; name: string };

export function LeadList({
  items,
  total,
  page,
  pageSize,
  stages,
  members,
  can,
  filters,
  lists,
  canShareLists,
}: {
  items: LeadListItem[];
  total: number;
  page: number;
  pageSize: number;
  stages: Stage[];
  members: Member[];
  can: LeadCapabilities;
  filters: Record<string, string | undefined>;
  lists: SmartListItem[];
  canShareLists: boolean;
}) {
  const t = useTranslations("leads");
  const tc = useTranslations("common");
  const te = useTranslations("errors");
  const ts = useTranslations("scores");
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [q, setQ] = useState(filters.q ?? "");
  const [showFilters, setShowFilters] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [owner, setOwner] = useState("");
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const view = filters.view ?? "open";
  const pages = Math.max(1, Math.ceil(total / pageSize));

  const go = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!("page" in patch)) next.delete("page");
    setSelected([]);
    router.push(`${path}?${next.toString()}`);
  };

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const allOnPage = items.length > 0 && items.every((i) => selected.includes(i.id));

  const reassign = () =>
    start(async () => {
      const r = await reassignLeadsAction({ leadIds: selected, ownerId: owner });
      if (r.ok) {
        setMsg({ tone: "success", text: t("reassigned", { count: r.data.changed }) });
        setSelected([]);
      } else setMsg({ tone: "error", text: te(r.error.code) });
      router.refresh();
    });

  const check = (id: string, name: string) =>
    can.reassign ? (
      <input
        type="checkbox"
        className="accent-brand-900 relative z-10 mt-1 size-5"
        checked={selected.includes(id)}
        onChange={() => toggle(id)}
        aria-label={t("cols.select", { name })}
      />
    ) : null;

  const filtered = Boolean(
    filters.q ||
    filters.stageId ||
    filters.ownerId ||
    filters.source ||
    filters.tag ||
    filters.idle ||
    filters.followup ||
    filters.band,
  );
  /** Pick-list filters in use; on phones they sit behind the Filters button. */
  const picked = [
    filters.stageId,
    filters.ownerId,
    filters.source,
    filters.followup,
    filters.idle,
    filters.band,
  ].filter(Boolean).length;
  /** What "Save as list" stores: the current filters, minus search text and paging. */
  const saveable = Object.fromEntries(
    (["view", "stageId", "ownerId", "source", "tag", "idle", "followup", "band", "sort"] as const)
      .filter((k) => filters[k])
      .map((k) => [k, filters[k]!]),
  );

  return (
    <div className="space-y-4">
      <SmartLists
        lists={lists}
        active={filters.list}
        canShare={canShareLists}
        current={saveable}
        onPick={(id) => router.push(id ? `${path}?list=${id}` : path)}
      />
      {/* Filters */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div
          role="tablist"
          aria-label={t("title")}
          className="glass-inset inline-flex max-w-full overflow-x-auto rounded-full p-1"
        >
          {(["open", "waiting", "won", "lost", "all"] as const).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => go({ view: v === "open" ? undefined : v })}
              className={
                view === v
                  ? "bg-brand-900 inline-flex h-9 items-center rounded-full px-4 text-[13px] font-medium text-white shadow"
                  : "text-ink-soft hover:text-brand-900 inline-flex h-9 items-center rounded-full px-4 text-[13px] font-medium"
              }
            >
              {t(`views.${v}`)}
            </button>
          ))}
        </div>
        <form
          role="search"
          className="relative w-full lg:max-w-sm"
          onSubmit={(e) => {
            e.preventDefault();
            go({ q: q.trim() || undefined });
          }}
        >
          <Search
            className="text-ink-muted pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("searchPlaceholder")}
            aria-label={tc("search")}
            className="pl-9"
            maxLength={80}
          />
        </form>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          className="lg:hidden"
          aria-expanded={showFilters}
          aria-controls="lead-filters"
          onClick={() => setShowFilters((v) => !v)}
        >
          <SlidersHorizontal aria-hidden />
          {picked ? t("filters.toggleCount", { n: picked }) : t("filters.toggle")}
        </Button>
        <div
          id="lead-filters"
          className={cn(showFilters ? "grid w-full grid-cols-2 gap-2" : "hidden", "lg:contents")}
        >
          <Select
            aria-label={t("filters.stage")}
            className="h-10 w-full lg:w-auto lg:min-w-40"
            value={filters.stageId ?? ""}
            onChange={(e) => go({ stageId: e.target.value || undefined })}
          >
            <option value="">{t("filters.anyStage")}</option>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          {members.length ? (
            <Select
              aria-label={t("filters.owner")}
              className="h-10 w-full lg:w-auto lg:min-w-40"
              value={filters.ownerId ?? ""}
              onChange={(e) => go({ ownerId: e.target.value || undefined })}
            >
              <option value="">{t("filters.anyOwner")}</option>
              <option value="me">{t("filters.me")}</option>
              <option value="none">{t("filters.unassigned")}</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </Select>
          ) : null}
          <Select
            aria-label={t("filters.source")}
            className="h-10 w-full lg:w-auto lg:min-w-40"
            value={filters.source ?? ""}
            onChange={(e) => go({ source: e.target.value || undefined })}
          >
            <option value="">{t("filters.anySource")}</option>
            {LEAD_SOURCES.map((s) => (
              <option key={s} value={s}>
                {t(`sources.${s}`)}
              </option>
            ))}
          </Select>
          <Select
            aria-label={t("filters.followup")}
            className="h-10 w-full lg:w-auto lg:min-w-40"
            value={filters.followup ?? ""}
            onChange={(e) => go({ followup: e.target.value || undefined })}
          >
            <option value="">{t("filters.anyFollowup")}</option>
            {FOLLOWUP_FILTERS.map((f) => (
              <option key={f} value={f}>
                {t(`followupFilter.${f}`)}
              </option>
            ))}
          </Select>
          <Select
            aria-label={ts("filter")}
            className="h-10 w-full lg:w-auto lg:min-w-32"
            value={filters.band ?? ""}
            onChange={(e) => go({ band: e.target.value || undefined })}
          >
            <option value="">{ts("anyBand")}</option>
            {SCORE_BANDS.map((b) => (
              <option key={b} value={b}>
                {ts(`band.${b}`)}
              </option>
            ))}
          </Select>
          <Select
            aria-label={ts("sort")}
            className="h-10 w-full lg:w-auto lg:min-w-40"
            value={filters.sort ?? "recent"}
            onChange={(e) => go({ sort: e.target.value === "score" ? "score" : undefined })}
          >
            <option value="recent">{ts("sortRecent")}</option>
            <option value="score">{ts("sortScore")}</option>
          </Select>
          <Select
            aria-label={t("filters.idle")}
            className="h-10 w-full lg:w-auto lg:min-w-36"
            value={filters.idle ?? ""}
            onChange={(e) => go({ idle: e.target.value || undefined })}
          >
            <option value="">{t("filters.anyIdle")}</option>
            {(["3", "7", "14", "30"] as const).map((d) => (
              <option key={d} value={d}>
                {t("filters.idleDays", { n: Number(d) })}
              </option>
            ))}
          </Select>
        </div>
        {filters.tag ? (
          <Button variant="secondary" size="sm" onClick={() => go({ tag: undefined })}>
            #{filters.tag} ×
          </Button>
        ) : null}
        {filtered ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setQ("");
              go({
                q: undefined,
                stageId: undefined,
                ownerId: undefined,
                source: undefined,
                tag: undefined,
                idle: undefined,
                followup: undefined,
                band: undefined,
                list: undefined,
              });
            }}
          >
            {t("filters.clear")}
          </Button>
        ) : null}
        <span className="text-ink-muted ml-auto text-[13px]">{t("count", { count: total })}</span>
      </div>

      {msg ? <Alert tone={msg.tone}>{msg.text}</Alert> : null}

      {/* Bulk reassign */}
      {can.reassign && selected.length > 0 ? (
        <div className="glass-dark sticky top-2 z-20 flex flex-wrap items-center gap-3 rounded-[var(--radius-card)] p-3 text-white">
          <span className="text-[14px] font-medium">
            {t("selected", { count: selected.length })}
          </span>
          <Select
            aria-label={t("reassignTo")}
            className="h-10 w-auto min-w-48 bg-white"
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
          >
            <option value="">{t("reassignTo")}</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name}
              </option>
            ))}
          </Select>
          <Button
            variant="onDark"
            disabled={!owner || pending}
            loading={pending}
            onClick={reassign}
          >
            {t("reassign")}
          </Button>
          <Button variant="onDark" onClick={() => setSelected([])}>
            {tc("cancel")}
          </Button>
        </div>
      ) : null}

      {items.length === 0 ? (
        <EmptyState
          icon={Users}
          title={filtered ? t("noResults") : t("emptyTitle")}
          body={filtered ? undefined : t("emptyBody")}
          action={
            !filtered && can.create ? (
              <Button asChild>
                <Link href="/leads/new">{can.partner ? t("register") : t("new")}</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Desktop table (solid surface, no blur) */}
          <div className="hidden md:block">
            <Table>
              <THead>
                <tr>
                  {can.reassign ? (
                    <TH className="w-10">
                      <input
                        type="checkbox"
                        className="accent-brand-900 size-5"
                        checked={allOnPage}
                        onChange={() => setSelected(allOnPage ? [] : items.map((i) => i.id))}
                        aria-label={t("cols.selectAll")}
                      />
                    </TH>
                  ) : null}
                  <TH>{t("cols.name")}</TH>
                  <TH>{t("cols.stage")}</TH>
                  <TH>{t("cols.budget")}</TH>
                  <TH>{t("cols.need")}</TH>
                  <TH>{t("cols.owner")}</TH>
                  <TH>{t("cols.activity")}</TH>
                  <TH className="w-36">{t("cols.actions")}</TH>
                </tr>
              </THead>
              <TBody>
                {items.map((l) => (
                  <TR key={l.id}>
                    {can.reassign ? <TD>{check(l.id, l.name)}</TD> : null}
                    <TD>
                      <Link
                        href={`/leads/${l.id}`}
                        className="tap-area text-brand-900 focus-visible:ring-brand-600 rounded font-semibold hover:underline focus-visible:ring-2 focus-visible:outline-none"
                      >
                        {l.name}
                      </Link>
                      {l.phone ? (
                        <p className="text-ink-muted text-[12px] tabular-nums">{l.phone.display}</p>
                      ) : null}
                    </TD>
                    <TD>
                      <span className="flex flex-col items-start gap-1">
                        <StageChip name={l.stageName} tone={l.stageTone} />
                        {l.score !== null && l.band ? (
                          <ScoreChip score={l.score} band={l.band} />
                        ) : null}
                        <OverdueChip n={l.overdueTasks} />
                        <SlaChip
                          dueAt={l.firstResponseDueAt}
                          respondedAt={l.firstRespondedAt}
                          closed={l.stageCategory !== "open"}
                        />
                      </span>
                    </TD>
                    <TD className="text-brand-900 font-semibold whitespace-nowrap">
                      {l.budgetMinPaise !== null || l.budgetMaxPaise !== null
                        ? formatBudget(l.budgetMinPaise, l.budgetMaxPaise, l.purpose)
                        : "—"}
                    </TD>
                    <TD className="text-ink-soft text-[13px]">
                      {[formatBhk(l.bhk), l.localities.slice(0, 2).join(", ")]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                      {l.tags.length ? (
                        <span className="mt-1 flex flex-wrap gap-1">
                          {l.tags.slice(0, 3).map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => go({ tag })}
                              className="bg-brand-50 text-brand-800 hover:bg-brand-100 rounded-full px-2 py-0.5 text-[11px]"
                            >
                              #{tag}
                            </button>
                          ))}
                        </span>
                      ) : null}
                    </TD>
                    <TD className="whitespace-nowrap">
                      <span className="inline-flex items-center gap-2 text-[13px]">
                        <Avatar name={l.ownerName ?? "?"} className="size-7 text-[11px]" />
                        {l.ownerName ?? t("unassigned")}
                      </span>
                    </TD>
                    <TD className="text-ink-muted text-[13px] whitespace-nowrap">
                      {formatDate(l.lastActivityAt)}
                    </TD>
                    <TD>
                      <LeadRowActions lead={l} />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          {/* Mobile cards */}
          <ul className="grid gap-3 md:hidden">
            {items.map((l) => (
              <li key={l.id}>
                <LeadCard
                  lead={l}
                  selectable={check(l.id, l.name)}
                  actions={<LeadRowActions lead={l} />}
                />
              </li>
            ))}
          </ul>
          {pages > 1 ? (
            <nav
              className="flex items-center justify-center gap-3"
              aria-label={t("pageOf", { page, pages })}
            >
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() => go({ page: String(page - 1) })}
              >
                <ChevronLeft aria-hidden /> {tc("previous")}
              </Button>
              <span className="text-ink-muted text-[13px]">{t("pageOf", { page, pages })}</span>
              <Button
                variant="secondary"
                size="sm"
                disabled={page >= pages}
                onClick={() => go({ page: String(page + 1) })}
              >
                {tc("next")} <ChevronRight aria-hidden />
              </Button>
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
