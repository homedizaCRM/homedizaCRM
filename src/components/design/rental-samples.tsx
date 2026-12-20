"use client";
import { LeaseEndChip } from "@/components/inventory/leases";
import { ListingCard } from "@/components/inventory/owners";
import type { OwnerListing } from "@/server/queries/owners";

const TODAY = "2026-12-20";

const base: Omit<OwnerListing, "id" | "listingKind" | "status" | "lease"> = {
  unitNumber: "B-604",
  projectId: null,
  projectName: null,
  society: "Shilp Residency",
  locality: "Prahlad Nagar",
  city: "Ahmedabad",
  floor: 6,
  bhk: 3,
  propertyType: "apartment",
  carpetSqft: 1450,
  superSqft: null,
  facing: null,
  pricePaise: null,
  rentPaise: 38_000_00n,
  depositPaise: 1_50_000_00n,
  maintenancePaise: 3_500_00n,
  furnishing: "semi_furnished",
  availableFrom: TODAY,
  ageYears: null,
  parkings: null,
  notes: null,
};

const RENTED: OwnerListing = {
  ...base,
  id: "00000000-0000-7000-8000-000000000601",
  listingKind: "rental",
  status: "rented",
  lease: {
    id: "00000000-0000-7000-8000-000000000611",
    status: "active",
    startOn: "2026-02-20",
    endOn: "2027-01-19",
    months: 11,
    lockInMonths: 6,
    noticeMonths: 1,
    rentPaise: 38_000_00n,
    depositPaise: 1_50_000_00n,
    escalationBps: 500,
    rentReminders: true,
    rentDueDay: 20,
    brokerageOwnerPaise: 19_000_00n,
    brokerageTenantPaise: 19_000_00n,
    renewedFromId: null,
    endedOn: null,
    endReason: null,
    unitId: "00000000-0000-7000-8000-000000000601",
    unitNumber: "B-604",
    society: "Shilp Residency",
    locality: "Prahlad Nagar",
    bhk: 3,
    ownerId: "00000000-0000-7000-8000-000000000621",
    ownerName: "Hemant Vyas",
    leadId: null,
    tenantName: "Arjun Nair",
    agentName: "Arjun Desai",
    billedOwnerPaise: "0",
    billedTenantPaise: "0",
  },
};

const RESALE: OwnerListing = {
  ...base,
  id: "00000000-0000-7000-8000-000000000602",
  listingKind: "resale",
  status: "available",
  unitNumber: "C-202",
  bhk: 2,
  carpetSqft: 980,
  pricePaise: 78_00_000_00n,
  rentPaise: null,
  depositPaise: null,
  maintenancePaise: null,
  furnishing: null,
  availableFrom: null,
  lease: null,
};

/** Owner listings and leases (M11) for the /design page. Sample data is fictional. */
export function RentalSamples() {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <LeaseEndChip endOn="2027-06-30" today={TODAY} />
        <LeaseEndChip endOn="2027-01-19" today={TODAY} />
        <LeaseEndChip endOn="2026-12-10" today={TODAY} />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <ListingCard u={RENTED} canManage={false} onEdit={() => {}} />
        <ListingCard u={RESALE} canManage={false} onEdit={() => {}} />
      </div>
    </div>
  );
}
