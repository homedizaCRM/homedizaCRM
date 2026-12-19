"use client";
import { CustomFieldsPanel } from "@/components/custom-fields/custom-fields-panel";
import { ColumnChart, HBars } from "@/components/reports/bars";
import { formatINR } from "@/lib/format";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const TREND = [
  0, 1_20_000, 0, 2_40_000, 1_85_000, 0, 3_10_000, 2_20_000, 0, 4_80_000, 2_60_000, 1_50_000,
];

/** Report bars and the custom-fields panel (M8) for the /design page. Sample data is fictional. */
export function ReportSamples() {
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="glass-shine space-y-6 rounded-[var(--radius-card)] p-5">
        <HBars
          ariaLabel="Open pipeline"
          rows={[
            { key: "new", label: "New", value: 42 },
            { key: "contacted", label: "Contacted", value: 31 },
            { key: "visit", label: "Site visit", value: 18 },
            { key: "neg", label: "Negotiation", value: 7 },
          ]}
        />
        <ColumnChart
          ariaLabel="Brokerage by month"
          points={TREND.map((v, i) => ({
            key: String(i),
            label: MONTHS[i]!,
            value: v,
            display: formatINR(BigInt(v) * 100n),
            title: `${MONTHS[i]}: ${formatINR(BigInt(v) * 100n)}`,
          }))}
        />
      </div>
      <CustomFieldsPanel
        entity="lead"
        id="00000000-0000-0000-0000-000000000000"
        data={{
          canEdit: false,
          defs: [
            {
              key: "home_loan_needed",
              label: "Home loan needed",
              type: "boolean",
              options: [],
              required: false,
            },
            {
              key: "preferred_floor",
              label: "Preferred floor",
              type: "select",
              options: ["Low", "Middle", "High"],
              required: false,
            },
            { key: "move_in_by", label: "Move-in by", type: "date", options: [], required: false },
            {
              key: "parking",
              label: "Parking",
              type: "multiselect",
              options: ["Covered", "EV charging"],
              required: false,
            },
          ],
          values: {
            home_loan_needed: true,
            preferred_floor: "High",
            move_in_by: "2027-03-31",
            parking: ["Covered", "EV charging"],
          },
        }}
      />
    </div>
  );
}
