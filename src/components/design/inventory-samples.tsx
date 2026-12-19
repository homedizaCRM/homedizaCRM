"use client";
import { useTranslations } from "next-intl";
import { PriceBreakdownList } from "@/components/inventory/dialogs";
import { cellTone } from "@/components/inventory/stacking-plan";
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
        <div className="flex flex-wrap gap-2">
          {UNIT_STATUSES.map((s) => (
            <StatusChip key={s} tone={s === "blocked" ? "neutral" : undefined} status={s}>
              {t(`unitStatus.${s}`)}
            </StatusChip>
          ))}
        </div>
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
