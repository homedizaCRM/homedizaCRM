"use client";
import { Check, Copy, ExternalLink, Link2, Minus, Send, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { EmptyState } from "@/components/crm/blocks";
import { StatusChip } from "@/components/crm/status-chip";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { cn } from "@/lib/cn";
import { formatArea, formatDate, formatINR, formatRent } from "@/lib/format";
import { MAX_SHARE_UNITS, SHARE_DAYS, type MatchReason } from "@/lib/matching";
import { createShareAction, revokeShareAction } from "@/server/actions/matching";
import type { LeadFollowups } from "@/server/queries/followups";
import type { LeadMatchData } from "@/server/queries/matching";

type Unit = LeadMatchData["units"][number];

/** Score as a small ring: brand green when it fits well, amber in the middle. */
export function ScoreRing({ score, label }: { score: number; label: string }) {
  const r = 18;
  const c = 2 * Math.PI * r;
  const tone = score >= 80 ? "text-brand-600" : "text-amber-500";
  return (
    <span
      className="relative inline-flex size-12 shrink-0 items-center justify-center"
      title={label}
    >
      <svg viewBox="0 0 44 44" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="22" cy="22" r={r} fill="none" strokeWidth="4" className="stroke-brand-100" />
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={`${(c * score) / 100} ${c}`}
          className={cn("stroke-current", tone)}
        />
      </svg>
      <span className="text-brand-900 text-[12px] font-semibold" aria-label={label}>
        {score}
      </span>
    </span>
  );
}

export function ReasonChips({
  reasons,
  bhk,
  locality,
  rental = false,
}: {
  reasons: MatchReason[];
  bhk: number | null;
  locality: string | null;
  /** Rental homes talk about move-in, not possession. */
  rental?: boolean;
}) {
  const t = useTranslations("matching.reason");
  const text = (r: MatchReason) => {
    const key =
      r.criterion === "budget"
        ? r.fit === "good"
          ? "good"
          : `${r.fit}_${r.detail ?? "over"}`
        : r.fit;
    const criterion = rental && r.criterion === "possession" ? "moveIn" : r.criterion;
    return t(`${criterion}.${key}`, { bhk: bhk ?? "", locality: locality ?? "" });
  };
  return (
    <ul className="flex flex-wrap gap-1.5">
      {reasons.map((r) => (
        <li
          key={r.criterion}
          className={cn(
            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
            r.fit === "good" && "bg-brand-50 text-brand-700",
            r.fit === "near" && "bg-amber-50 text-amber-800",
            r.fit === "off" && "bg-rose-50 text-rose-700",
          )}
        >
          {r.fit === "good" ? (
            <Check className="size-3" aria-hidden />
          ) : r.fit === "near" ? (
            <Minus className="size-3" aria-hidden />
          ) : (
            <X className="size-3" aria-hidden />
          )}
          {text(r)}
        </li>
      ))}
    </ul>
  );
}

export function LeadMatches({
  leadId,
  m,
  f,
}: {
  leadId: string;
  m: LeadMatchData;
  f: Pick<LeadFollowups, "templates" | "whatsapp">;
}) {
  const t = useTranslations("matching");
  const [picked, setPicked] = useState<string[]>([]);
  const [sharing, setSharing] = useState(false);
  const toggle = (id: string) =>
    setPicked((p) =>
      p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX_SHARE_UNITS ? p : [...p, id],
    );

  if (m.needsCriteria)
    return <EmptyState icon={Sparkles} title={t("needsCriteriaTitle")} body={t("needsCriteria")} />;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
        <p className="text-ink-muted text-[13px]">
          {m.rental ? t("subtitleRental") : t("subtitle")}
        </p>
      </div>
      {m.units.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title={t("emptyTitle")}
          body={m.rental ? t("emptyRental") : t("empty")}
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2" data-testid="match-list">
          {m.units.map((u) => (
            <MatchCard
              key={u.id}
              u={u}
              picked={picked.includes(u.id)}
              canPick={m.can.share}
              onToggle={() => toggle(u.id)}
            />
          ))}
        </ul>
      )}

      {picked.length > 0 ? (
        <div className="glass-dark sticky bottom-20 z-20 flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-white lg:bottom-4">
          <span className="text-[14px] font-medium">{t("selected", { count: picked.length })}</span>
          <span className="flex gap-2">
            <Button variant="ghost" size="sm" className="text-white" onClick={() => setPicked([])}>
              {t("clear")}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setSharing(true)}>
              <Link2 aria-hidden /> {t("share")}
            </Button>
          </span>
        </div>
      ) : null}

      <ShareLinks leadId={leadId} m={m} />

      {sharing ? (
        <ShareDialog
          leadId={leadId}
          unitIds={picked}
          f={f}
          onClose={(done) => {
            setSharing(false);
            if (done) setPicked([]);
          }}
        />
      ) : null}
    </div>
  );
}

function MatchCard({
  u,
  picked,
  canPick,
  onToggle,
}: {
  u: Unit;
  picked: boolean;
  canPick: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations("matching");
  const ti = useTranslations("inventory");
  const where = [u.towerName ? `${u.towerName} · ${u.unitNumber}` : u.unitNumber, u.locality]
    .filter(Boolean)
    .join(" · ");
  return (
    <li
      data-testid="match-card"
      className={cn(
        "glass-shine relative flex flex-col gap-3 rounded-[var(--radius-card)] p-4 transition-shadow",
        picked && "ring-brand-600 ring-2",
      )}
    >
      <div className="flex items-start gap-3">
        <ScoreRing score={u.score} label={t("score", { score: u.score })} />
        <div className="min-w-0 flex-1">
          <p className="text-brand-900 truncate text-[15px] font-semibold">
            {u.projectName ?? u.society ?? u.unitNumber}
          </p>
          <p className="text-ink-muted truncate text-[12px]">{where}</p>
          <p className="text-ink-soft mt-0.5 text-[12px]">
            {[u.bhk ? `${u.bhk} BHK` : null, u.carpetSqft ? formatArea(u.carpetSqft) : null]
              .filter(Boolean)
              .join(" · ")}
            {u.listingKind === "resale" ? ` · ${t("resale")}` : ""}
            {u.listingKind === "rental" && u.furnishing
              ? ` · ${ti(`rental.furnishings.${u.furnishing}`)}`
              : ""}
          </p>
        </div>
        {canPick ? (
          <label className="focus-within:ring-brand-600 -m-1 inline-flex size-10 cursor-pointer items-center justify-center rounded-xl focus-within:ring-2">
            <input
              type="checkbox"
              checked={picked}
              onChange={onToggle}
              className="accent-brand-700 size-5"
              aria-label={t("select", { unit: u.unitNumber })}
            />
          </label>
        ) : null}
      </div>
      <ReasonChips
        reasons={u.reasons}
        bhk={u.bhk}
        locality={u.locality}
        rental={u.listingKind === "rental"}
      />
      <div className="mt-auto flex items-end justify-between gap-2">
        <span className="text-price text-[18px] font-semibold">
          {u.listingKind === "rental"
            ? u.rentPaise !== null
              ? formatRent(u.rentPaise)
              : "—"
            : u.pricePaise !== null
              ? formatINR(u.pricePaise)
              : "—"}
        </span>
        <span className="flex items-center gap-2">
          {u.sharedAt ? (
            <StatusChip tone="sky" dot={false}>
              {t("shared", { date: formatDate(u.sharedAt) })}
            </StatusChip>
          ) : null}
          {u.projectId ? (
            <Link
              href={`/inventory/projects/${u.projectId}`}
              className="text-brand-700 hover:text-brand-900 focus-visible:ring-brand-600 inline-flex size-9 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none"
              aria-label={t("openProject")}
            >
              <ExternalLink className="size-4" aria-hidden />
            </Link>
          ) : null}
        </span>
      </div>
    </li>
  );
}

function ShareLinks({ leadId, m }: { leadId: string; m: LeadMatchData }) {
  const t = useTranslations("matching.links");
  const te = useTranslations("errors");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (!m.shares.length) return null;
  const revoke = (shareId: string) =>
    start(async () => {
      const r = await revokeShareAction({ shareId });
      setError(r.ok ? null : te(r.error.code));
      if (r.ok) router.refresh();
    });
  return (
    <Card className="p-5" data-testid="share-links" data-lead={leadId}>
      <h3 className="text-brand-900 mb-3 text-[15px] font-semibold">{t("title")}</h3>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <ul className="divide-line divide-y">
        {m.shares.map((s) => {
          const state = s.state;
          return (
            <li
              key={s.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-[13px]"
            >
              <StatusChip tone={state === "active" ? "emerald" : "neutral"}>{t(state)}</StatusChip>
              <span className="text-ink font-medium">{t("homes", { count: s.units })}</span>
              <span className="text-ink-muted">
                {formatDate(s.createdAt)}
                {s.createdByName ? ` · ${t("by", { name: s.createdByName })}` : ""}
              </span>
              <span className="text-ink-soft">{t("views", { count: s.viewCount })}</span>
              {state === "active" ? (
                <>
                  <span className="text-ink-muted">
                    {t("expires", { date: formatDate(s.expiresAt) })}
                  </span>
                  {m.can.share ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="ml-auto"
                      disabled={pending}
                      onClick={() => revoke(s.id)}
                    >
                      {t("revoke")}
                    </Button>
                  ) : null}
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export function ShareDialog({
  leadId,
  unitIds,
  f,
  onClose,
}: {
  leadId: string;
  unitIds: string[];
  f: Pick<LeadFollowups, "templates" | "whatsapp">;
  onClose: (done: boolean) => void;
}) {
  const t = useTranslations("matching.dialog");
  const te = useTranslations("errors");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState("7");
  const [note, setNote] = useState("");
  const [how, setHow] = useState("self");
  const [done, setDone] = useState<{ url: string; sent: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const templates = f.templates.filter((x) => x.variables.some((v) => v.field === "share.link"));
  const canSend = f.whatsapp.mode !== "off" && f.whatsapp.consent && f.whatsapp.hasPhone;

  const create = () =>
    start(async () => {
      const r = await createShareAction({
        leadId,
        unitIds,
        days: Number(days),
        note: note.trim() || null,
        templateId: how === "self" ? null : how,
      });
      if (!r.ok) {
        setError(
          r.error.code === "validation" && r.error.message ? r.error.message : te(r.error.code),
        );
        return;
      }
      setError(null);
      setDone({ url: r.data.url, sent: r.data.sent });
      router.refresh();
    });

  const copy = async () => {
    if (!done) return;
    await navigator.clipboard.writeText(done.url).catch(() => undefined);
    setCopied(true);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose(Boolean(done))}>
      <DialogContent
        title={done ? t("ready") : t("title", { count: unitIds.length })}
        description={done ? undefined : t("description")}
      >
        {error ? <Alert tone="error">{error}</Alert> : null}
        {done ? (
          <div className="space-y-4" data-testid="share-ready">
            {done.sent ? <Alert tone="success">{t("sentNote")}</Alert> : null}
            <p
              className="glass-inset text-ink rounded-xl px-3 py-2.5 font-mono text-[12px] break-all"
              data-testid="share-url"
            >
              {done.url}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={copy}>
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                {copied ? t("copied") : t("copy")}
              </Button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(t("message", { url: done.url }))}`}
                target="_blank"
                rel="noopener noreferrer"
                className="press focus-visible:ring-brand-600 inline-flex h-10 items-center gap-2 rounded-xl bg-[#1FAF38] px-4 text-[14px] font-medium text-white focus-visible:ring-2 focus-visible:outline-none"
              >
                <Send className="size-4" aria-hidden /> {t("openWhatsApp")}
              </a>
              <Button variant="ghost" onClick={() => onClose(true)}>
                {t("done")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <Field label={t("days")} htmlFor="share-days">
              <Select id="share-days" value={days} onChange={(e) => setDays(e.target.value)}>
                {SHARE_DAYS.map((d) => (
                  <option key={d} value={d}>
                    {t("day", { count: d })}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("note")} htmlFor="share-note">
              <Textarea
                id="share-note"
                rows={2}
                maxLength={300}
                value={note}
                placeholder={t("notePlaceholder")}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
            <Field label={t("send")} htmlFor="share-how">
              <Select id="share-how" value={how} onChange={(e) => setHow(e.target.value)}>
                <option value="self">{t("self")}</option>
                {canSend
                  ? templates.map((x) => (
                      <option key={x.id} value={x.id}>
                        {t("template", { label: x.label })}
                      </option>
                    ))
                  : null}
              </Select>
            </Field>
            {!templates.length ? (
              <p className="text-ink-muted text-[12px]">{t("noTemplate")}</p>
            ) : !f.whatsapp.consent ? (
              <p className="text-ink-muted text-[12px]">{t("noConsent")}</p>
            ) : null}
            <Button className="w-full" disabled={pending} onClick={create}>
              <Link2 aria-hidden /> {how === "self" ? t("create") : t("createAndSend")}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
