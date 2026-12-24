import { ArrowLeft, Users } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EmptyState, PageHeader } from "@/components/crm/blocks";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { CustomFieldsPanel } from "@/components/custom-fields/custom-fields-panel";
import { ReasonChips, ScoreRing } from "@/components/matching/lead-matches";
import { ListingCard } from "@/components/inventory/portals";
import { UnitPriceHistory } from "@/components/price-news/price-news";
import { UnitOffersCard } from "@/components/inventory/resale";
import { unitOffersQuery } from "@/server/queries/resale";
import { load } from "@/server/ops/page";
import { unitListing } from "@/server/queries/portal-listings";
import { customPanel } from "@/server/queries/custom-fields";
import { unitMatches } from "@/server/queries/matching";
import {
  formatArea,
  formatBhk,
  formatINR,
  formatPriceRange,
  formatRent,
  formatRentRange,
  istDateKey,
} from "@/lib/format";
import { isUuid } from "@/lib/uuid";

export const metadata = { title: "Matching buyers" };

export default async function UnitBuyersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [d, custom, listing] = await Promise.all([
    load(() => unitMatches.run({ unitId: id })),
    customPanel("unit", id),
    load(() => unitListing.run({ unitId: id })),
  ]);
  const t = await getTranslations("matching");
  const ti = await getTranslations("inventory");
  const u = d.unit;
  const rental = u.listingKind === "rental";
  const offers =
    u.listingKind === "resale" && u.ownerId && d.can.owners
      ? await load(() => unitOffersQuery.run({ unitId: id }))
      : null;
  const title = [
    u.projectName ?? u.society,
    u.towerName ? `${u.towerName} · ${u.unitNumber}` : u.unitNumber,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      {u.projectId ? (
        <Link
          href={`/inventory/projects/${u.projectId}`}
          className="text-ink-soft hover:text-brand-900 mb-2 inline-flex h-10 items-center gap-1.5 text-[14px]"
        >
          <ArrowLeft className="size-4" aria-hidden /> {t("buyers.back")}
        </Link>
      ) : null}
      {u.ownerId && d.can.owners ? (
        <Link
          href={`/inventory/owners/${u.ownerId}`}
          className="text-ink-soft hover:text-brand-900 mb-2 inline-flex h-10 items-center gap-1.5 text-[14px]"
        >
          <ArrowLeft className="size-4" aria-hidden /> {ti("rental.ownerLink")}
        </Link>
      ) : null}
      <PageHeader
        eyebrow={rental ? t("buyers.titleRental") : t("buyers.title")}
        title={title}
        description={rental ? t("buyers.subtitleRental") : t("buyers.subtitle")}
      />
      <div className="glass-shine mb-6 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-[var(--radius-card)] p-5 text-[14px]">
        <StatusChip status={u.status} tone={u.status === "blocked" ? "neutral" : undefined}>
          {ti(`unitStatus.${u.status}`)}
        </StatusChip>
        <span className="text-price text-[22px] font-semibold">
          {rental
            ? u.rentPaise !== null
              ? formatRent(u.rentPaise)
              : "—"
            : u.pricePaise !== null
              ? formatINR(u.pricePaise)
              : "—"}
        </span>
        <span className="text-ink-soft">
          {[
            u.bhk ? `${u.bhk} BHK` : null,
            u.carpetSqft ? formatArea(u.carpetSqft) : null,
            u.locality,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      {rental ? null : <UnitPriceHistory items={d.priceHistory} />}
      {offers ? <UnitOffersCard d={offers} today={istDateKey(new Date())} /> : null}
      {listing ? <ListingCard d={listing} /> : null}
      {custom ? <CustomFieldsPanel entity="unit" id={id} data={custom} className="mb-6" /> : null}
      {!d.can.leads ? (
        <EmptyState icon={Users} title={t("buyers.title")} body={t("buyers.noLeads")} />
      ) : d.leads.length === 0 ? (
        <EmptyState icon={Users} title={t("buyers.title")} body={t("buyers.empty")} />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2" data-testid="buyer-list">
          {d.leads.map((l) => (
            <li
              key={l.id}
              data-testid="buyer-card"
              className="glass-shine flex flex-col gap-3 rounded-[var(--radius-card)] p-4"
            >
              <div className="flex items-start gap-3">
                <ScoreRing score={l.score} label={t("score", { score: l.score })} />
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/leads/${l.id}`}
                    className="tap-area text-brand-900 focus-visible:ring-brand-600 rounded text-[15px] font-semibold hover:underline focus-visible:ring-2 focus-visible:outline-none"
                  >
                    {l.name}
                  </Link>
                  <p className="text-ink-muted text-[12px]">
                    {[
                      l.budgetMinPaise !== null || l.budgetMaxPaise !== null
                        ? t("buyers.budget", {
                            range: rental
                              ? formatRentRange(l.budgetMinPaise, l.budgetMaxPaise)
                              : formatPriceRange(l.budgetMinPaise, l.budgetMaxPaise),
                          })
                        : null,
                      l.bhk.length ? formatBhk(l.bhk) : null,
                      l.ownerName ? t("buyers.owner", { name: l.ownerName }) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <StatusChip tone={l.stageTone as ChipTone}>{l.stageName}</StatusChip>
              </div>
              <ReasonChips reasons={l.reasons} bhk={u.bhk} locality={u.locality} rental={rental} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
