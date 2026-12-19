import { Handshake } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import type { LeadDetail } from "@/server/queries/leads";
import { formatDate, formatINR } from "@/lib/format";
import { BookingStageChip } from "./chips";

/** Right-rail card on a lead: its bookings, or a shortcut to record one. */
export function LeadBookingsCard({ d }: { d: LeadDetail }) {
  const t = useTranslations("bookings");
  if (!d.can.bookings) return null;
  const canBook = d.can.book && !d.bookings.some((b) => b.stage !== "cancelled");
  if (!d.bookings.length && !canBook) return null;
  return (
    <div className="glass-shine space-y-3 rounded-[var(--radius-card)] p-5">
      <h2 className="text-brand-900 flex items-center gap-2 text-[15px] font-semibold">
        <Handshake className="size-4" aria-hidden /> {t("title")}
      </h2>
      {d.bookings.map((b) => (
        <Link
          key={b.id}
          href={`/bookings/${b.id}`}
          className="glass-inset focus-visible:ring-brand-600 flex items-center justify-between gap-2 rounded-2xl px-3 py-2.5 hover:bg-white focus-visible:ring-2 focus-visible:outline-none"
        >
          <span>
            <span className="text-price block text-[15px] font-semibold">
              {formatINR(b.agreementValuePaise)}
            </span>
            <span className="text-ink-muted text-[12px]">{formatDate(b.bookedOn)}</span>
          </span>
          <BookingStageChip stage={b.stage} />
        </Link>
      ))}
      {canBook ? (
        <Link
          href={`/bookings?lead=${d.lead.id}`}
          className={buttonVariants({ variant: "primary", className: "w-full" })}
        >
          {t("leadLink")}
        </Link>
      ) : null}
    </div>
  );
}
