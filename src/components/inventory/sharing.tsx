"use client";
import {
  Building2,
  Check,
  Handshake,
  Link2,
  Plus,
  Radio,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { EmptyState } from "@/components/crm/blocks";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { CopyField } from "@/components/settings/sources";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/cn";
import { formatArea, formatDate, formatDateTime, formatINR, formatTime } from "@/lib/format";
import {
  LIVE_REFRESH_SECONDS,
  PARTNER_HOLD_HOURS,
  PARTNER_STATUSES,
  SHARE_LINK_DAYS,
  type HoldRequestStatus,
  type PartnerStatus,
} from "@/lib/sharing";
import {
  addPartnerLinkAction,
  createInventoryShareAction,
  decideHoldRequestAction,
  removePartnerLinkAction,
  requestPartnerHoldAction,
  revokeInventoryShareAction,
  setShareOptionsAction,
} from "@/server/actions/sharing";
import type { LiveUnit, LiveView } from "@/server/domain/sharing";
import type { PartnerLinkRow, PartnerLinkView, ProjectSharing } from "@/server/queries/sharing";

// ---- Shared pieces --------------------------------------------------------------------------------

const PARTNER_TONE: Record<PartnerStatus, ChipTone> = {
  available: "emerald",
  on_hold: "amber",
  booked: "violet",
  not_offered: "neutral",
};

const REQUEST_TONE: Record<HoldRequestStatus, ChipTone> = {
  pending: "sky",
  approved: "emerald",
  declined: "rose",
};

export function PartnerStatusChip({ status }: { status: PartnerStatus }) {
  const t = useTranslations("sharing");
  return <StatusChip tone={PARTNER_TONE[status]}>{t(`status.${status}`)}</StatusChip>;
}

export function HoldRequestChip({ status }: { status: HoldRequestStatus }) {
  const t = useTranslations("sharing");
  return <StatusChip tone={REQUEST_TONE[status]}>{t(`request.${status}`)}</StatusChip>;
}

/** Refresh the page's data every 30 seconds while it is in view and `paused` is false. */
export function useLiveRefresh(paused = false) {
  const router = useRouter();
  useEffect(() => {
    if (paused) return;
    const tick = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const id = setInterval(tick, LIVE_REFRESH_SECONDS * 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [paused, router]);
}

/** For server-rendered pages (the public live page): just keeps the data fresh. */
export function LiveRefresh() {
  useLiveRefresh();
  return null;
}

/** Counts and the flats, tower by tower. `onPick` makes available flats clickable. */
export function LiveGrid({ view, onPick }: { view: LiveView; onPick?: (u: LiveUnit) => void }) {
  const t = useTranslations("sharing");
  const [onlyFree, setOnlyFree] = useState(false);
  const towers = view.towers
    .map((tw) => ({
      ...tw,
      units: onlyFree ? tw.units.filter((u) => u.status === "available") : tw.units,
    }))
    .filter((tw) => tw.units.length);
  return (
    <div className="space-y-5">
      <label className="text-ink-soft inline-flex h-10 items-center gap-2 text-[13px]">
        <Switch checked={onlyFree} onCheckedChange={setOnlyFree} />
        {t("onlyAvailable")}
      </label>
      <ul className="flex flex-wrap gap-2" aria-label={t("countsLabel")}>
        {PARTNER_STATUSES.map((s) => (
          <li key={s}>
            <StatusChip tone={PARTNER_TONE[s]}>
              {t(`status.${s}`)}: {view.counts[s]}
            </StatusChip>
          </li>
        ))}
      </ul>
      {towers.map((tw) => (
        <section key={tw.id ?? "none"} aria-label={tw.name ?? t("otherFlats")}>
          <h3 className="text-ink mb-2 text-[15px] font-semibold">{tw.name ?? t("otherFlats")}</h3>
          <ul
            className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5"
            data-testid="live-units"
          >
            {tw.units.map((u) => {
              const pick = onPick && u.status === "available";
              const body = (
                <>
                  <span className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-ink text-[14px] font-semibold whitespace-nowrap">
                      {u.unitNumber}
                    </span>
                    <PartnerStatusChip status={u.status} />
                  </span>
                  <span className="text-ink-muted mt-1 block text-[12px]">
                    {[
                      u.bhk ? t("bhk", { n: u.bhk }) : null,
                      u.carpetSqft ? formatArea(u.carpetSqft) : null,
                      u.floor !== null ? t("floor", { n: u.floor }) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {u.allInPaise !== null || u.pricePaise !== null ? (
                    <span className="text-brand-900 mt-1 block text-[14px] font-semibold">
                      {formatINR(u.allInPaise ?? u.pricePaise!)}
                      {u.allInPaise !== null ? (
                        <span className="text-ink-muted ml-1 text-[11px] font-normal">
                          {t("allIn")}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                </>
              );
              return (
                <li key={u.id}>
                  {pick ? (
                    <button
                      type="button"
                      onClick={() => onPick(u)}
                      aria-label={t("askFor", { unit: u.unitNumber })}
                      className="hover:border-brand-600 focus-visible:ring-brand-600 border-line block w-full rounded-2xl border bg-white p-3 text-left transition-transform duration-200 hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:outline-none motion-reduce:transition-none"
                    >
                      {body}
                    </button>
                  ) : (
                    <div
                      className={cn(
                        "border-line rounded-2xl border p-3",
                        u.status === "available" ? "bg-white" : "bg-gray-50",
                      )}
                    >
                      {body}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

// ---- Sharing firm: project → Partners tab ---------------------------------------------------------

export function ProjectSharingPanel({ projectId, d }: { projectId: string; d: ProjectSharing }) {
  const t = useTranslations("sharing");
  const [adding, setAdding] = useState(false);
  const pending = d.requests.filter((r) => r.status === "pending");
  const answered = d.requests.filter((r) => r.status !== "pending");
  return (
    <div className="space-y-5">
      <Card>
        <CardBody className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="max-w-2xl">
              <h2 className="text-brand-900 text-[17px] font-semibold">{t("project.title")}</h2>
              <p className="text-ink-soft mt-1 text-[14px]">{t("project.intro")}</p>
            </div>
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden /> {t("project.add")}
            </Button>
          </div>
        </CardBody>
      </Card>

      <section id="partner-requests" aria-labelledby="pr-title" className="space-y-2">
        <h3 id="pr-title" className="text-ink text-[15px] font-semibold">
          {t("project.requests")}
        </h3>
        {!pending.length ? (
          <p className="text-ink-muted text-[14px]">{t("project.noRequests")}</p>
        ) : (
          <ul className="grid gap-3 lg:grid-cols-2">
            {pending.map((r) => (
              <RequestCard key={r.id} r={r} />
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="pl-title" className="space-y-2">
        <h3 id="pl-title" className="text-ink text-[15px] font-semibold">
          {t("project.links")}
        </h3>
        {!d.links.length ? (
          <EmptyState icon={Link2} title={t("project.emptyTitle")} body={t("project.emptyBody")} />
        ) : (
          <ul className="grid gap-3 lg:grid-cols-2">
            {d.links.map((l) => (
              <LinkCard key={l.id} l={l} />
            ))}
          </ul>
        )}
      </section>

      {answered.length ? (
        <section aria-labelledby="pa-title" className="space-y-2">
          <h3 id="pa-title" className="text-ink text-[15px] font-semibold">
            {t("project.answered")}
          </h3>
          <ul className="divide-line border-line divide-y rounded-2xl border bg-white">
            {answered.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-[13px]">
                <span className="text-ink font-medium">{r.unitNumber}</span>
                <span className="text-ink-soft">
                  {r.requesterFirm} · {r.requesterName}
                </span>
                <HoldRequestChip status={r.status} />
                {r.decidedAt ? (
                  <span className="text-ink-muted">{formatDateTime(r.decidedAt)}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {adding ? <NewLinkDialog projectId={projectId} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

type Req = ProjectSharing["requests"][number];

function RequestCard({ r }: { r: Req }) {
  const t = useTranslations("sharing");
  const { run, pending, error } = useRun();
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  return (
    <li className="glass-shine rounded-[var(--radius-card)] p-4" data-testid="hold-request">
      {error ? (
        <Alert tone="error" className="mb-2">
          {error}
        </Alert>
      ) : null}
      <p className="text-ink text-[15px] font-semibold">
        {t("project.asks", { firm: r.requesterFirm, unit: r.unitNumber })}
      </p>
      <p className="text-ink-muted text-[12px]">
        {t("project.askedBy", {
          name: r.requesterName,
          hours: r.hours,
          at: formatDateTime(r.createdAt),
        })}
      </p>
      {r.note ? <p className="text-ink-soft mt-2 text-[13px]">“{r.note}”</p> : null}
      {declining ? (
        <div className="mt-3 space-y-2">
          <Field label={t("project.reason")} htmlFor={`dr-${r.id}`}>
            <Input
              id={`dr-${r.id}`}
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeclining(false)}>
              {t("cancel")}
            </Button>
            <Button
              variant="danger"
              disabled={pending}
              onClick={() =>
                run(() => decideHoldRequestAction({ id: r.id, approve: false, reason }))
              }
            >
              {t("project.decline")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={pending}
            onClick={() => run(() => decideHoldRequestAction({ id: r.id, approve: true }))}
          >
            <Check aria-hidden /> {t("project.approve", { hours: r.hours })}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setDeclining(true)}>
            <X aria-hidden /> {t("project.decline")}
          </Button>
        </div>
      )}
    </li>
  );
}

type LinkRow = ProjectSharing["links"][number];

function LinkCard({ l }: { l: LinkRow }) {
  const t = useTranslations("sharing");
  const { run, pending, error } = useRun();
  const [confirm, setConfirm] = useState(false);
  const state = l.revokedAt ? "off" : l.live ? "live" : "ended";
  const tone: ChipTone = state === "live" ? "emerald" : state === "off" ? "rose" : "neutral";
  const set = (p: { showPrices?: boolean; allowHolds?: boolean }) =>
    run(() =>
      setShareOptionsAction({
        id: l.id,
        showPrices: p.showPrices ?? l.showPrices,
        allowHolds: p.allowHolds ?? l.allowHolds,
      }),
    );
  return (
    <li data-testid="live-link">
      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-ink flex items-center gap-1.5 text-[15px] font-semibold">
              <Handshake className="text-brand-600 size-4" aria-hidden /> {l.partnerName}
            </p>
            <p className="text-ink-muted text-[12px]">
              {state === "live"
                ? t("project.until", { date: formatDate(l.expiresAt) })
                : state === "off"
                  ? t("project.offSince", { date: formatDate(l.revokedAt!) })
                  : t("project.endedOn", { date: formatDate(l.expiresAt) })}
              {" · "}
              {l.lastViewedAt
                ? t("project.seen", { n: l.viewCount, at: formatDateTime(l.lastViewedAt) })
                : t("project.notSeen")}
            </p>
          </div>
          <StatusChip tone={tone}>{t(`project.state.${state}`)}</StatusChip>
        </div>
        {error ? (
          <Alert tone="error" className="mt-2">
            {error}
          </Alert>
        ) : null}
        {l.live && l.url ? (
          <div className="mt-3 space-y-3">
            <CopyField id={`ll-${l.id}`} label={t("project.link")} value={l.url} />
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <label className="text-ink-soft inline-flex h-10 items-center gap-2 text-[13px]">
                <Switch
                  checked={l.showPrices}
                  disabled={pending}
                  onCheckedChange={(v) => set({ showPrices: v })}
                  aria-label={t("project.showPricesFor", { name: l.partnerName })}
                />
                {t("project.showPrices")}
              </label>
              <label className="text-ink-soft inline-flex h-10 items-center gap-2 text-[13px]">
                <Switch
                  checked={l.allowHolds}
                  disabled={pending}
                  onCheckedChange={(v) => set({ allowHolds: v })}
                  aria-label={t("project.allowHoldsFor", { name: l.partnerName })}
                />
                {t("project.allowHolds")}
              </label>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
              <Trash2 aria-hidden /> {t("project.switchOff")}
            </Button>
          </div>
        ) : null}
      </Card>
      {confirm ? (
        <Dialog open onOpenChange={(v) => !v && setConfirm(false)}>
          <DialogContent
            title={t("project.switchOffTitle", { name: l.partnerName })}
            description={t("project.switchOffBody")}
          >
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirm(false)}>
                {t("cancel")}
              </Button>
              <Button
                variant="danger"
                disabled={pending}
                onClick={() =>
                  run(
                    () => revokeInventoryShareAction({ id: l.id }),
                    () => setConfirm(false),
                  )
                }
              >
                {t("project.switchOff")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </li>
  );
}

function NewLinkDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const t = useTranslations("sharing");
  const { run, pending, error, fieldErr } = useRun();
  const [partnerName, setName] = useState("");
  const [days, setDays] = useState("90");
  const [showPrices, setShowPrices] = useState(true);
  const [allowHolds, setAllowHolds] = useState(true);
  const [url, setUrl] = useState<string | null>(null);
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={t("new.title")} description={t("new.body")}>
        {url ? (
          <div className="space-y-3">
            <Alert tone="success">{t("new.done")}</Alert>
            <CopyField id="new-live-link" label={t("project.link")} value={url} />
            <div className="flex justify-end">
              <Button onClick={onClose}>{t("done")}</Button>
            </div>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const r = await createInventoryShareAction({
                  projectId,
                  partnerName,
                  days: Number(days),
                  showPrices,
                  allowHolds,
                });
                if (r.ok) setUrl(r.data.url);
                return r;
              });
            }}
          >
            {error ? <Alert tone="error">{error}</Alert> : null}
            <Field
              label={t("new.partner")}
              htmlFor="nl-partner"
              hint={t("new.partnerHint")}
              error={fieldErr("partnerName")}
            >
              <Input
                id="nl-partner"
                maxLength={120}
                value={partnerName}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </Field>
            <Field label={t("new.days")} htmlFor="nl-days">
              <Select id="nl-days" value={days} onChange={(e) => setDays(e.target.value)}>
                {SHARE_LINK_DAYS.map((d) => (
                  <option key={d} value={d}>
                    {t("new.dayOption", { n: d })}
                  </option>
                ))}
              </Select>
            </Field>
            <label className="text-ink-soft flex items-start gap-2 text-[13px]">
              <input
                type="checkbox"
                className="accent-brand-700 mt-0.5 size-4"
                checked={showPrices}
                onChange={(e) => setShowPrices(e.target.checked)}
              />
              {t("new.showPrices")}
            </label>
            <label className="text-ink-soft flex items-start gap-2 text-[13px]">
              <input
                type="checkbox"
                className="accent-brand-700 mt-0.5 size-4"
                checked={allowHolds}
                onChange={(e) => setAllowHolds(e.target.checked)}
              />
              {t("new.allowHolds")}
            </label>
            <p className="text-ink-muted text-[12px]">{t("new.never")}</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                {t("cancel")}
              </Button>
              <Button type="submit" disabled={pending}>
                <Link2 aria-hidden /> {t("new.create")}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---- Partner firm: Inventory → Partner inventory --------------------------------------------------

export function PartnerLinkList({ rows, canAdd }: { rows: PartnerLinkRow[]; canAdd: boolean }) {
  const t = useTranslations("sharing");
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-ink-soft max-w-2xl text-[14px]">{t("partners.intro")}</p>
        {canAdd ? (
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden /> {t("partners.add")}
          </Button>
        ) : null}
      </div>
      {!rows.length ? (
        <EmptyState
          icon={Handshake}
          title={t("partners.emptyTitle")}
          body={canAdd ? t("partners.emptyBody") : t("partners.emptyAsk")}
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((r) => (
            <li key={r.id} data-testid="partner-link">
              <Link
                href={`/inventory/partners/${r.id}`}
                className="glass-shine focus-visible:ring-brand-600 block rounded-[var(--radius-card)] p-4 transition-transform duration-200 hover:-translate-y-1.5 focus-visible:ring-2 focus-visible:outline-none motion-reduce:transition-none"
              >
                <p className="text-brand-900 flex items-center gap-1.5 text-[15px] font-semibold">
                  <Building2 className="size-4" aria-hidden /> {r.label}
                </p>
                <p className="text-ink-muted mt-1 text-[12px]">
                  {t("partners.added", {
                    name: r.addedByName ?? "—",
                    date: formatDate(r.createdAt),
                  })}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {adding ? <AddPartnerDialog onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

function AddPartnerDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("sharing");
  const router = useRouter();
  const { run, pending, error, fieldErr } = useRun();
  const [link, setLink] = useState("");
  const [label, setLabel] = useState("");
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={t("partners.addTitle")} description={t("partners.addBody")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const r = await addPartnerLinkAction({ link, label: label || undefined });
              if (r.ok) router.push(`/inventory/partners/${r.data.id}`);
              return r;
            });
          }}
        >
          {error && !fieldErr("link") ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("partners.link")} htmlFor="pl-link" error={fieldErr("link")}>
            <Input
              id="pl-link"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="https://…/live/…"
              required
            />
          </Field>
          <Field label={t("partners.label")} htmlFor="pl-label" hint={t("partners.labelHint")}>
            <Input
              id="pl-label"
              maxLength={120}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {t("partners.save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PartnerLiveView({
  d,
  canHold,
  canRemove,
}: {
  d: PartnerLinkView;
  canHold: boolean;
  canRemove: boolean;
}) {
  const t = useTranslations("sharing");
  const router = useRouter();
  const [unit, setUnit] = useState<LiveUnit | null>(null);
  const [removing, setRemoving] = useState(false);
  const { run, pending, error } = useRun();
  useLiveRefresh(Boolean(unit || removing) || !d.live);
  const live = d.live;
  const remove = (
    <Button variant="ghost" onClick={() => setRemoving(true)}>
      <Trash2 aria-hidden /> {t("partners.remove")}
    </Button>
  );
  return (
    <div className="space-y-5">
      {!live ? (
        <Card>
          <CardBody className="space-y-3">
            <h2 className="text-brand-900 text-[17px] font-semibold">{d.link.label}</h2>
            <Alert tone="info">{t("partners.gone")}</Alert>
            {canRemove ? remove : null}
          </CardBody>
        </Card>
      ) : (
        <>
          <section className="glass-green rounded-[var(--radius-card)] p-6 text-white">
            <p className="text-mint flex items-center gap-2 text-[13px] font-medium tracking-widest uppercase">
              <Building2 className="size-4" aria-hidden /> {live.view.firmName}
            </p>
            <h2 className="mt-2 text-[24px] font-semibold tracking-tight text-white">
              {live.view.project.name}
            </h2>
            <p className="text-[14px] text-white/80">
              {live.view.project.locality}, {live.view.project.city}
              {live.view.project.reraNumber
                ? ` · ${t("rera", { n: live.view.project.reraNumber })}`
                : ""}
              {live.view.project.possessionDate
                ? ` · ${t("possession", { date: formatDate(live.view.project.possessionDate) })}`
                : ""}
            </p>
            <p className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-white/75">
              <Radio className="text-mint size-3.5" aria-hidden />
              {t("updated", { at: formatTime(live.view.at) })}
              <button
                type="button"
                onClick={() => router.refresh()}
                className="focus-visible:ring-mint inline-flex h-10 items-center gap-1 rounded-xl px-2 text-white hover:underline focus-visible:ring-2 focus-visible:outline-none"
              >
                <RefreshCw className="size-3.5" aria-hidden /> {t("refresh")}
              </button>
            </p>
          </section>
          {live.view.allowHolds && canHold ? (
            <p className="text-ink-soft text-[14px]">{t("partners.pickHint")}</p>
          ) : !live.view.allowHolds ? (
            <p className="text-ink-muted text-[14px]">{t("partners.noHolds")}</p>
          ) : null}
          <Card>
            <CardBody>
              <LiveGrid
                view={live.view}
                onPick={live.view.allowHolds && canHold ? setUnit : undefined}
              />
            </CardBody>
          </Card>
          <section aria-labelledby="my-req" className="space-y-2">
            <h3 id="my-req" className="text-ink text-[15px] font-semibold">
              {t("partners.requests")}
            </h3>
            {!live.requests.length ? (
              <p className="text-ink-muted text-[14px]">{t("partners.noRequests")}</p>
            ) : (
              <ul className="divide-line border-line divide-y rounded-2xl border bg-white">
                {live.requests.map((r) => (
                  <li
                    key={r.id}
                    className="flex flex-wrap items-center gap-2 px-4 py-3 text-[13px]"
                    data-testid="my-hold-request"
                  >
                    <span className="text-ink font-medium">{r.unitNumber}</span>
                    <HoldRequestChip status={r.status} />
                    <span className="text-ink-soft">
                      {r.status === "approved" && r.holdUntil
                        ? t("partners.heldUntil", { at: formatDateTime(r.holdUntil) })
                        : r.status === "declined" && r.declineReason
                          ? r.declineReason
                          : t("partners.askedBy", {
                              name: r.requesterName,
                              at: formatDateTime(r.createdAt),
                            })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {canRemove ? remove : null}
        </>
      )}
      {unit && live ? (
        <AskHoldDialog linkId={d.link.id} unit={unit} onClose={() => setUnit(null)} />
      ) : null}
      {removing ? (
        <Dialog open onOpenChange={(v) => !v && setRemoving(false)}>
          <DialogContent title={t("partners.removeTitle")} description={t("partners.removeBody")}>
            {error ? <Alert tone="error">{error}</Alert> : null}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setRemoving(false)}>
                {t("cancel")}
              </Button>
              <Button
                variant="danger"
                disabled={pending}
                onClick={() =>
                  run(
                    () => removePartnerLinkAction({ id: d.link.id }),
                    () => router.push("/inventory?tab=partners"),
                  )
                }
              >
                {t("partners.remove")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

function AskHoldDialog({
  linkId,
  unit,
  onClose,
}: {
  linkId: string;
  unit: LiveUnit;
  onClose: () => void;
}) {
  const t = useTranslations("sharing");
  const { run, pending, error } = useRun();
  const [hours, setHours] = useState("48");
  const [note, setNote] = useState("");
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={t("ask.title", { unit: unit.unitNumber })} description={t("ask.body")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                requestPartnerHoldAction({
                  linkId,
                  unitId: unit.id,
                  hours: Number(hours),
                  note: note || undefined,
                }),
              onClose,
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("ask.hours")} htmlFor="ah-hours">
            <Select id="ah-hours" value={hours} onChange={(e) => setHours(e.target.value)}>
              {PARTNER_HOLD_HOURS.map((h) => (
                <option key={h} value={h}>
                  {t("ask.hourOption", { n: h })}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("ask.note")} htmlFor="ah-note" hint={t("ask.noteHint")}>
            <Input
              id="ah-note"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {t("ask.send")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
