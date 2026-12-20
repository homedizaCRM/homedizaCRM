"use client";
import { useTranslations } from "next-intl";
import { PriceBreakdownList } from "@/components/inventory/dialogs";
import { MandateNote, MandatePhaseChip, TargetBar } from "@/components/inventory/mandates";
import { cellTone, PlanCell } from "@/components/inventory/stacking-plan";
import { StatusChip } from "@/components/crm/status-chip";
import { cn } from "@/lib/cn";
import { formatINR } from "@/lib/format";
import { UNIT_STATUSES } from "@/lib/inventory-options";
import type { SheetInput } from "@/lib/pricing";

const SHEET: SheetInput = {
  basis: "carpet",
  baseRatePaise: 6_500_00n,
  floorRisePaise: 25_00n,
  floorRiseFrom: 3,
  charges: [
    { label: "Covered parking", kind: "fixed", amountPaise: 3_00_000_00n },
    { label: "PLC (garden view)", kind: "per_sqft", amountPaise: 150_00n },
  ],
  gstBps: 500,
  stampDutyBps: 490,
};

const SAMPLE = {
  unitNumber: "A-1401",
  bhk: 3,
  status: "available" as const,
  pricePaise: 1_90_00_000_00n,
  rentPaise: null,
  listingKind: "primary" as const,
};

/** Inventory components (M5) for the /design page. Sample data is fictional. */
export function InventorySamples() {
  const t = useTranslations("inventory");
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-3">
        <p className="text-ink-muted text-[12px]">Stacking plan cells, one per unit status</p>
        <div className="flex flex-wrap gap-2">
          {UNIT_STATUSES.map((s, i) => (
            <span
              key={s}
              className={cn(
                "flex min-h-16 w-24 flex-col justify-center rounded-xl border bg-gradient-to-br px-2.5 py-1.5",
                cellTone(s),
              )}
            >
              <span className="font-semibold">A-{(i + 1) * 100 + 2}</span>
              <span className="text-[11px] opacity-80">2 BHK</span>
              <span className="text-[11px] font-medium">
                {formatINR(BigInt(72_00_000_00 + i * 50_000_00))}
              </span>
            </span>
          ))}
        </div>
        <p className="text-ink-muted text-[12px]">
          Tower map (M13): fits a lead with a score, dimmed by a filter, selected to share, held
          with time left, and the compact all-towers cell
        </p>
        <div className="flex flex-wrap gap-2">
          <PlanCell u={{ ...SAMPLE, unitNumber: "A-1401" }} score={92} />
          <PlanCell u={{ ...SAMPLE, unitNumber: "A-1402" }} dim />
          <PlanCell u={{ ...SAMPLE, unitNumber: "A-1301" }} score={88} selecting selected />
          <PlanCell
            u={{ ...SAMPLE, unitNumber: "A-702", status: "hold" }}
            left={{ unit: "h", n: 3 }}
          />
          <PlanCell u={{ ...SAMPLE, unitNumber: "B-702", status: "hold" }} compact />
        </div>
        <div className="flex flex-wrap gap-2">
          {UNIT_STATUSES.map((s) => (
            <StatusChip key={s} tone={s === "blocked" ? "neutral" : undefined} status={s}>
              {t(`unitStatus.${s}`)}
            </StatusChip>
          ))}
        </div>
      </div>
      <div className="space-y-3">
        <p className="text-ink-muted text-[12px]">
          Developer mandates (M15): progress towards the target (under, over, no target), the
          mandate phase chip (amber in the last 30 days) and the project-page note
        </p>
        <div className="grid max-w-xl gap-4 sm:grid-cols-2">
          <TargetBar label="Units sold" done={7} target={12} />
          <TargetBar
            label="Sales value"
            done={26_50_00_000_00n}
            target={24_00_00_000_00n}
            format={(n) => formatINR(BigInt(n))}
          />
          <TargetBar label="Units sold" done={3} target={null} />
        </div>
        <div className="flex flex-wrap gap-2">
          <MandatePhaseChip phase="active" endsOn="2027-06-30" today="2026-12-20" />
          <MandatePhaseChip phase="active" endsOn="2027-01-10" today="2026-12-20" />
          <MandatePhaseChip phase="upcoming" endsOn="2027-12-31" today="2026-12-20" />
          <MandatePhaseChip phase="ended" endsOn="2026-11-30" today="2026-12-20" />
        </div>
        <MandateNote
          m={{
            id: "00000000-0000-7000-8000-000000000010",
            kind: "exclusive",
            endsOn: "2027-01-13",
            developerName: "Sample Developers",
          }}
        />
      </div>
      <div className="glass-inset rounded-2xl p-4">
        <p className="text-ink mb-2 text-[13px] font-medium">
          Price breakdown (1,100 sq ft, floor 6)
        </p>
        <PriceBreakdownList sheet={SHEET} area={1100} floor={6} />
      </div>
    </div>
  );
}
