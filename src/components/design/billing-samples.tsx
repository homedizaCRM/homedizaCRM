"use client";
import { PlanCard } from "@/components/settings/billing";
import { Button } from "@/components/ui/button";

const QUOTE = {
  taxablePaise: 299_400n,
  cgstPaise: 26_946n,
  sgstPaise: 26_946n,
  igstPaise: 0n,
  totalPaise: 353_292n,
};

/** The plan card in its three most common states. */
export function BillingSamples() {
  const base = { seats: 6, pricePerSeatPaise: 49_900n, quote: QUOTE };
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <PlanCard
        o={{
          ...base,
          status: "trialing",
          state: {
            phase: "trial",
            readOnly: false,
            endsAt: new Date("2026-12-24T00:00:00Z"),
            daysLeft: 4,
            remind: true,
          },
        }}
        action={<Button size="sm">Pay now</Button>}
      />
      <PlanCard
        o={{
          ...base,
          status: "active",
          state: {
            phase: "active",
            readOnly: false,
            endsAt: new Date("2027-01-18T00:00:00Z"),
            daysLeft: 30,
            remind: false,
          },
        }}
      />
      <PlanCard
        o={{
          ...base,
          status: "past_due",
          state: { phase: "read_only", readOnly: true, endsAt: null, daysLeft: null, remind: true },
        }}
        action={<Button size="sm">Pay now</Button>}
      />
    </div>
  );
}
