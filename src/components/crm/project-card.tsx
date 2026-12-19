import { Building2, CalendarClock, MapPin } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PriceText } from "./price";
import { StatusChip } from "./status-chip";
import { formatBhk, formatDate } from "@/lib/format";

export type ProjectCardData = {
  id: string;
  name: string;
  locality: string;
  city: string;
  developerName: string | null;
  status: "pre_launch" | "under_construction" | "ready_to_move";
  bhkOptions: number[];
  minPricePaise: bigint | null;
  maxPricePaise: bigint | null;
  possessionDate: string | null;
  reraNumber: string | null;
};

export async function ProjectCard({
  p,
  href,
  note,
}: {
  p: ProjectCardData;
  href?: string;
  /** A short extra line under the price, such as how many units are free. */
  note?: string;
}) {
  const t = await getTranslations("inventory");
  const body = (
    <article className="glass-shine lift media-zoom flex h-full flex-col rounded-[var(--radius-card)] p-3">
      <div className="from-brand-700 via-brand-800 to-brand-950 relative flex h-36 items-end overflow-hidden rounded-[var(--radius-media)] bg-gradient-to-br p-4">
        <Building2 className="text-mint/60 absolute top-4 right-4 size-10" aria-hidden />
        <StatusChip status={p.status}>{t(`status.${p.status}`)}</StatusChip>
      </div>
      <div className="flex flex-1 flex-col px-2 pt-3 pb-2">
        <h3 className="text-brand-900 text-[17px] font-semibold tracking-tight">{p.name}</h3>
        <p className="text-ink-muted mt-0.5 flex items-center gap-1 text-[13px]">
          <MapPin className="size-3.5" aria-hidden /> {p.locality}, {p.city}
        </p>
        {p.developerName ? (
          <p className="text-ink-muted mt-0.5 text-[12px]">
            {t("by", { developer: p.developerName })}
          </p>
        ) : null}
        <div className="mt-3 flex items-end justify-between gap-2">
          <div>
            <PriceText min={p.minPricePaise} max={p.maxPricePaise} />
            <p className="text-ink-soft text-[12px]">{formatBhk(p.bhkOptions)}</p>
            {note ? <p className="text-brand-700 text-[12px] font-medium">{note}</p> : null}
          </div>
          {p.possessionDate ? (
            <p className="text-ink-muted flex items-center gap-1 text-[12px]">
              <CalendarClock className="size-3.5" aria-hidden />
              {formatDate(p.possessionDate)}
            </p>
          ) : null}
        </div>
      </div>
    </article>
  );
  return href ? (
    <Link href={href} className="block rounded-[var(--radius-card)]">
      {body}
    </Link>
  ) : (
    body
  );
}
