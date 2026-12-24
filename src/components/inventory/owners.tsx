"use client";
import {
  Building,
  CalendarDays,
  FileSignature,
  Home,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Search,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { EmptyState } from "@/components/crm/blocks";
import { StatusChip } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert, Avatar } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import {
  createOwnerAction,
  setListingStatusAction,
  updateOwnerAction,
} from "@/server/actions/owners";
import type { OwnerDetail, OwnerListing, OwnerListItem } from "@/server/queries/owners";
import { formatArea, formatDate, formatINR, formatINRFull, formatRent } from "@/lib/format";
import { CONSENT_SOURCES } from "@/lib/lead-options";
import { emptyUnit, typedAmount, UnitDialog, type Option, type UnitDraft } from "./dialogs";
import { LeaseSummary, NewLeaseDialog, type TenantLead } from "./leases";

// ---- List -------------------------------------------------------------------------------------------

export function OwnerList({
  items,
  q: initialQ,
  canManage,
  hasMore,
  page,
}: {
  items: OwnerListItem[];
  q: string;
  canManage: boolean;
  hasMore: boolean;
  page: number;
}) {
  const t = useTranslations("owners");
  const router = useRouter();
  const path = usePathname();
  const [q, setQ] = useState(initialQ);
  const [adding, setAdding] = useState(false);
  const go = (next: { q?: string; page?: number }) => {
    const p = new URLSearchParams({ tab: "owners" });
    const nq = next.q ?? q;
    if (nq) p.set("q", nq);
    if (next.page && next.page > 1) p.set("page", String(next.page));
    router.push(`${path}?${p.toString()}`);
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <form
          role="search"
          className="relative min-w-56 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            go({ q: q.trim(), page: 1 });
          }}
        >
          <Search
            className="text-ink-muted pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            aria-label={t("search")}
            placeholder={t("search")}
            className="pl-9"
            maxLength={60}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </form>
        {canManage ? (
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden /> {t("add")}
          </Button>
        ) : null}
      </div>

      {!items.length ? (
        <EmptyState
          icon={Users}
          title={initialQ ? t("noResults") : t("emptyTitle")}
          body={initialQ ? undefined : t("emptyBody")}
        />
      ) : (
        <>
          <div className="hidden md:block">
            <Table>
              <THead>
                <tr>
                  <TH>{t("cols.name")}</TH>
                  <TH>{t("cols.phone")}</TH>
                  <TH>{t("cols.homes")}</TH>
                  <TH>{t("cols.available")}</TH>
                  <TH>{t("cols.since")}</TH>
                </tr>
              </THead>
              <TBody>
                {items.map((o) => (
                  <TR key={o.id}>
                    <TD>
                      <Link
                        href={`/inventory/owners/${o.id}`}
                        className="tap-area text-brand-900 focus-visible:ring-brand-600 rounded font-semibold hover:underline focus-visible:ring-2 focus-visible:outline-none"
                      >
                        {o.name}
                      </Link>
                      {o.city ? <p className="text-ink-muted text-[12px]">{o.city}</p> : null}
                    </TD>
                    <TD className="text-ink-soft text-[13px] tabular-nums">
                      {o.phone?.display ?? "—"}
                    </TD>
                    <TD className="text-[13px]">{homesLine(t, o)}</TD>
                    <TD className="text-[13px]">{o.available}</TD>
                    <TD className="text-ink-muted text-[13px] whitespace-nowrap">
                      {formatDate(o.ownerSince)}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <ul className="grid gap-3 md:hidden">
            {items.map((o) => (
              <li key={o.id}>
                <Link
                  href={`/inventory/owners/${o.id}`}
                  className="glass-shine focus-visible:ring-brand-600 block rounded-[var(--radius-card)] p-4 focus-visible:ring-2 focus-visible:outline-none"
                >
                  <span className="flex items-center gap-3">
                    <Avatar name={o.name} className="size-9 text-[12px]" />
                    <span className="min-w-0">
                      <span className="text-brand-900 block truncate font-semibold">{o.name}</span>
                      <span className="text-ink-muted block text-[13px] tabular-nums">
                        {o.phone?.display ?? o.city ?? ""}
                      </span>
                    </span>
                  </span>
                  <span className="text-ink-soft mt-2 block text-[13px]">{homesLine(t, o)}</span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="flex justify-between">
            {page > 1 ? (
              <Button variant="ghost" onClick={() => go({ page: page - 1 })}>
                {t("prev")}
              </Button>
            ) : (
              <span />
            )}
            {hasMore ? (
              <Button variant="secondary" onClick={() => go({ page: page + 1 })}>
                {t("more")}
              </Button>
            ) : null}
          </div>
        </>
      )}
      {adding ? <OwnerDialog open onOpenChange={setAdding} /> : null}
    </div>
  );
}

function homesLine(
  t: ReturnType<typeof useTranslations<"owners">>,
  o: { rentals: number; resale: number },
) {
  const parts = [
    o.rentals ? t("rentals", { n: o.rentals }) : null,
    o.resale ? t("resale", { n: o.resale }) : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : t("noHomes");
}

// ---- Add / edit -------------------------------------------------------------------------------------

export function OwnerDialog({
  open,
  onOpenChange,
  edit,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Editing: phone and email are write-only (blank keeps the stored value). */
  edit?: { id: string; name: string; city: string | null };
}) {
  const t = useTranslations("owners.form");
  const tl = useTranslations("leads");
  const router = useRouter();
  const { run, pending, error, fieldErr } = useRun();
  const [d, setD] = useState({
    name: edit?.name ?? "",
    phone: "",
    email: "",
    city: edit?.city ?? "Ahmedabad",
    source: "call" as (typeof CONSENT_SOURCES)[number],
    confirmed: false,
  });
  const [dupe, setDupe] = useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={edit ? t("editTitle") : t("title")}
        description={edit ? undefined : t("body")}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (edit) {
              run(
                () =>
                  updateOwnerAction({
                    ownerId: edit.id,
                    name: d.name,
                    phone: d.phone,
                    email: d.email,
                    city: d.city,
                  }),
                () => onOpenChange(false),
              );
              return;
            }
            run(async () => {
              const r = await createOwnerAction({
                name: d.name,
                phone: d.phone,
                email: d.email,
                city: d.city,
                consent: { source: d.source, confirmed: d.confirmed as true },
              });
              if (r.ok) {
                if (r.data.status === "duplicate") setDupe(r.data.ownerId);
                else router.push(`/inventory/owners/${r.data.ownerId}`);
              }
              return r;
            });
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          {dupe ? (
            <Alert tone="info">
              {t("duplicate")}{" "}
              <Link href={`/inventory/owners/${dupe}`} className="tap-area font-medium underline">
                {t("openExisting")}
              </Link>
            </Alert>
          ) : null}
          <Field label={t("name")} htmlFor="o-name" error={fieldErr("name")}>
            <Input
              id="o-name"
              required
              maxLength={120}
              value={d.name}
              onChange={(e) => setD({ ...d, name: e.target.value })}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label={t("phone")}
              htmlFor="o-phone"
              hint={edit ? t("keepBlank") : undefined}
              error={fieldErr("phone")}
            >
              <Input
                id="o-phone"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                maxLength={24}
                value={d.phone}
                onChange={(e) => setD({ ...d, phone: e.target.value })}
              />
            </Field>
            <Field
              label={t("email")}
              htmlFor="o-email"
              hint={edit ? t("keepBlank") : undefined}
              error={fieldErr("email")}
            >
              <Input
                id="o-email"
                type="email"
                autoComplete="off"
                maxLength={200}
                value={d.email}
                onChange={(e) => setD({ ...d, email: e.target.value })}
              />
            </Field>
          </div>
          <Field label={t("city")} htmlFor="o-city" error={fieldErr("city")}>
            <Input
              id="o-city"
              maxLength={60}
              value={d.city}
              onChange={(e) => setD({ ...d, city: e.target.value })}
            />
          </Field>
          {!edit ? (
            <div className="glass-inset space-y-3 rounded-2xl p-4">
              <Field label={t("consentSource")} htmlFor="o-src">
                <Select
                  id="o-src"
                  value={d.source}
                  onChange={(e) =>
                    setD({ ...d, source: e.target.value as (typeof CONSENT_SOURCES)[number] })
                  }
                >
                  {CONSENT_SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {tl(`consentSources.${s}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <label className="flex items-start gap-3 text-[14px]">
                <input
                  type="checkbox"
                  className="accent-brand-900 mt-0.5 size-5"
                  checked={d.confirmed}
                  onChange={(e) => setD({ ...d, confirmed: e.target.checked })}
                />
                <span>{t("consent")}</span>
              </label>
              {fieldErr("consent.confirmed") ? (
                <p className="text-[12px] text-rose-700" role="alert">
                  {fieldErr("consent.confirmed")}
                </p>
              ) : null}
            </div>
          ) : null}
          <Button type="submit" className="w-full" loading={pending}>
            {edit ? t("save") : t("create")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- One owner --------------------------------------------------------------------------------------

export function OwnerView({ d }: { d: OwnerDetail }) {
  const t = useTranslations("owners");
  const tl = useTranslations("leads");
  const o = d.owner;
  const [editing, setEditing] = useState(false);
  const [listing, setListing] = useState<UnitDraft | null>(null);
  return (
    <div className="space-y-5">
      <Card className="p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar name={o.name} className="size-12 text-[14px]" />
            <div className="min-w-0">
              <h1 className="text-brand-900 truncate text-2xl font-semibold tracking-tight">
                {o.name}
              </h1>
              <p className="text-ink-muted flex flex-wrap gap-x-3 text-[13px]">
                {o.phone ? <span className="tabular-nums">{o.phone.display}</span> : null}
                {o.city ? <span>{o.city}</span> : null}
                <span>{t("since", { date: formatDate(o.ownerSince) })}</span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {o.phone?.tel ? (
              <Button asChild variant="secondary">
                <a href={`tel:${o.phone.tel}`}>
                  <Phone aria-hidden /> {t("call")}
                </a>
              </Button>
            ) : null}
            {o.phone?.wa ? (
              <Button asChild variant="whatsapp">
                <a href={`https://wa.me/${o.phone.wa}`} target="_blank" rel="noopener noreferrer">
                  <MessageCircle aria-hidden /> {t("whatsapp")}
                </a>
              </Button>
            ) : null}
            {d.can.manage && !o.erased ? (
              <Button variant="ghost" onClick={() => setEditing(true)}>
                <Pencil aria-hidden /> {t("edit")}
              </Button>
            ) : null}
          </div>
        </div>
        {o.phone?.masked ? (
          <p className="text-ink-muted mt-3 text-[12px]">{t("maskedHint")}</p>
        ) : null}
      </Card>

      <section aria-labelledby="owner-homes" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="owner-homes" className="text-brand-900 text-xl font-semibold tracking-tight">
            {t("homes")}
          </h2>
          {d.can.manage && !o.erased ? (
            <Button onClick={() => setListing(emptyUnit({ listingKind: "rental" }))}>
              <Plus aria-hidden /> {t("addHome")}
            </Button>
          ) : null}
        </div>
        {!d.listings.length ? (
          <EmptyState icon={Home} title={t("noHomesTitle")} body={t("noHomesBody")} />
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {d.listings.map((u) => (
              <li key={u.id}>
                <ListingCard
                  u={u}
                  canManage={d.can.manage}
                  tenantLeads={d.tenantLeads}
                  onEdit={() => setListing(listingDraft(u))}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      {d.consents.length ? (
        <Card className="p-5">
          <h2 className="text-brand-900 mb-2 text-[17px] font-semibold">{t("consents")}</h2>
          <ul className="text-ink-soft space-y-1 text-[13px]">
            {d.consents.map((c) => (
              <li key={c.id}>
                {t("consentLine", {
                  date: formatDate(c.grantedAt),
                  source: tl(`consentSources.${c.source}`),
                })}
                {c.withdrawnAt ? ` · ${t("withdrawn")}` : ""}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {editing ? (
        <OwnerDialog
          open
          onOpenChange={setEditing}
          edit={{ id: o.id, name: o.name, city: o.city }}
        />
      ) : null}
      {listing ? (
        <UnitDialog
          open
          onOpenChange={(v) => !v && setListing(null)}
          ownerId={o.id}
          projects={d.projects as Option[]}
          initial={listing}
        />
      ) : null}
    </div>
  );
}

function listingDraft(u: OwnerListing): UnitDraft {
  return emptyUnit({
    id: u.id,
    listingKind: u.listingKind,
    projectId: u.projectId ?? "",
    unitNumber: u.unitNumber,
    floor: u.floor?.toString() ?? "",
    bhk: u.bhk?.toString() ?? "",
    propertyType: u.propertyType,
    carpetSqft: u.carpetSqft?.toString() ?? "",
    superSqft: u.superSqft?.toString() ?? "",
    facing: u.facing ?? "",
    price: typedAmount(u.pricePaise),
    society: u.society ?? "",
    locality: u.locality ?? "",
    city: u.city ?? "",
    ageYears: u.ageYears?.toString() ?? "",
    parkings: u.parkings?.toString() ?? "",
    notes: u.notes ?? "",
    rent: typedAmount(u.rentPaise),
    deposit: typedAmount(u.depositPaise),
    maintenance: typedAmount(u.maintenancePaise),
    furnishing: u.furnishing ?? "",
    availableFrom: u.availableFrom ?? "",
  });
}

/** A rental or resale home of the owner: what it is, its price or rent, and its status. */
export function ListingCard({
  u,
  canManage,
  tenantLeads = [],
  onEdit,
}: {
  u: OwnerListing;
  canManage: boolean;
  /** Open enquiries a lease can be signed with. */
  tenantLeads?: TenantLead[];
  onEdit: () => void;
}) {
  const t = useTranslations("inventory");
  const tr = useTranslations("inventory.rental");
  const to = useTranslations("owners");
  const { run, pending, error } = useRun();
  const [signing, setSigning] = useState(false);
  const rental = u.listingKind === "rental";
  const lease = u.lease?.status === "active" ? u.lease : null;
  const statuses = (
    rental
      ? (["available", "blocked", "rented"] as const)
      : (["available", "blocked", "sold"] as const)
  ).filter((s) => s !== u.status);
  const where = [u.projectName ?? u.society, u.locality].filter(Boolean).join(", ");
  return (
    <div
      className="glass-shine lift h-full rounded-[var(--radius-card)] p-5"
      data-testid="listing-card"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-ink-muted text-[12px] font-medium tracking-wide uppercase">
            {t(`listing.${u.listingKind}`)}
          </p>
          <p className="text-ink truncate text-[16px] font-semibold">
            {[u.bhk ? `${u.bhk} BHK` : null, t(`propertyType.${u.propertyType}`)]
              .filter(Boolean)
              .join(" ")}
          </p>
          <p className="text-ink-soft flex items-center gap-1 text-[13px]">
            <Building className="size-3.5" aria-hidden /> {where || u.unitNumber}
          </p>
        </div>
        <StatusChip status={u.status} tone={u.status === "blocked" ? "neutral" : undefined}>
          {t(`unitStatus.${u.status}`)}
        </StatusChip>
      </div>
      <p className="text-price text-kpi mt-3 font-semibold tracking-tight">
        {rental
          ? u.rentPaise !== null
            ? formatRent(u.rentPaise)
            : "—"
          : u.pricePaise !== null
            ? formatINR(u.pricePaise)
            : "—"}
      </p>
      <dl className="text-ink-soft mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[13px]">
        {rental && u.depositPaise !== null ? (
          <div>
            <dt className="text-ink-muted text-[11px]">{tr("deposit")}</dt>
            <dd>{formatINRFull(u.depositPaise)}</dd>
          </div>
        ) : null}
        {rental && u.furnishing ? (
          <div>
            <dt className="text-ink-muted text-[11px]">{tr("furnishing")}</dt>
            <dd>{tr(`furnishings.${u.furnishing}`)}</dd>
          </div>
        ) : null}
        {u.carpetSqft ? (
          <div>
            <dt className="text-ink-muted text-[11px]">{t("unit.carpet")}</dt>
            <dd>{formatArea(u.carpetSqft)}</dd>
          </div>
        ) : null}
        {rental && u.availableFrom ? (
          <div>
            <dt className="text-ink-muted text-[11px]">{tr("availableFrom")}</dt>
            <dd className="inline-flex items-center gap-1">
              <CalendarDays className="size-3.5" aria-hidden /> {formatDate(u.availableFrom)}
            </dd>
          </div>
        ) : null}
      </dl>
      {lease ? <LeaseSummary lease={lease} canManage={canManage} /> : null}
      {error ? <p className="mt-2 text-[12px] text-rose-700">{error}</p> : null}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {rental && !lease && canManage && u.status !== "sold" ? (
          <Button size="sm" onClick={() => setSigning(true)}>
            <FileSignature aria-hidden /> {to("recordLease")}
          </Button>
        ) : null}
        {u.status === "available" ? (
          <Link
            href={`/inventory/units/${u.id}`}
            className="text-brand-700 hover:bg-brand-50 focus-visible:ring-brand-600 inline-flex h-10 items-center gap-2 rounded-xl px-3 text-[14px] font-medium focus-visible:ring-2 focus-visible:outline-none"
          >
            <Users className="size-4" aria-hidden /> {to("matches")}
          </Link>
        ) : null}
        {canManage ? (
          <>
            <Button variant="ghost" size="sm" onClick={onEdit}>
              <Pencil aria-hidden /> {to("editHome")}
            </Button>
            {lease ? null : (
              <>
                <label className="sr-only" htmlFor={`ls-${u.id}`}>
                  {t("unit.markAs")}
                </label>
                <select
                  id={`ls-${u.id}`}
                  className="glass-inset text-brand-900 focus-visible:ring-brand-600 h-10 rounded-xl px-3 text-[14px] focus-visible:ring-2 focus-visible:outline-none"
                  value=""
                  disabled={pending}
                  onChange={(e) => {
                    const status = statuses.find((s) => s === e.target.value);
                    if (status) run(() => setListingStatusAction({ unitId: u.id, status }));
                  }}
                >
                  <option value="">{t("unit.markAs")}…</option>
                  {statuses.map((s) => (
                    <option key={s} value={s}>
                      {t(`unitStatus.${s}`)}
                    </option>
                  ))}
                </select>
              </>
            )}
          </>
        ) : null}
      </div>
      {signing ? (
        <NewLeaseDialog unit={u} leads={tenantLeads} onClose={() => setSigning(false)} />
      ) : null}
    </div>
  );
}
