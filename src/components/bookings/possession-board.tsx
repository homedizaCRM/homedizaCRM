import { KeyRound } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/crm/blocks";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { PossessionListData } from "@/server/queries/possession";
import { formatDate } from "@/lib/format";
import { DaysLeft, PossessionStatusChip } from "./possession";

/** M42: Bookings → Possession. A plain table on desktop, cards on phones (no blur on rows). */
export async function PossessionBoard({ d }: { d: PossessionListData }) {
  const t = await getTranslations("possession.list");
  if (!d.rows.length) return <EmptyState icon={KeyRound} title={t("title")} body={t("empty")} />;
  return (
    <section data-testid="possession-list">
      <p className="text-ink-muted mb-3 text-[13px]">{t("subtitle")}</p>
      <div className="hidden rounded-[var(--radius-card)] border border-white/70 bg-white md:block">
        <Table>
          <THead>
            <TR>
              <TH>{t("buyer")}</TH>
              <TH>{t("unit")}</TH>
              <TH>{t("date")}</TH>
              <TH>{t("checklist")}</TH>
              <TH>{t("snags")}</TH>
              <TH>{t("status")}</TH>
            </TR>
          </THead>
          <TBody>
            {d.rows.map((r) => (
              <TR key={r.bookingId}>
                <TD>
                  <Link
                    href={`/bookings/${r.bookingId}`}
                    className="tap-area text-brand-900 focus-visible:ring-brand-600 rounded font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
                  >
                    {r.buyerName}
                  </Link>
                  {r.ownerName ? <p className="text-ink-muted text-[12px]">{r.ownerName}</p> : null}
                </TD>
                <TD className="text-ink-soft">
                  {[r.projectName, r.unitNumber].filter(Boolean).join(" · ") || "—"}
                </TD>
                <TD>
                  <p className="tabular-nums">
                    {r.possessionOn ? formatDate(r.possessionOn) : "—"}
                  </p>
                  <DaysLeft days={r.daysLeft} className="text-[12px]" />
                </TD>
                <TD className="tabular-nums">
                  {r.progress.done}/{r.progress.total}
                </TD>
                <TD className={r.openSnags ? "font-semibold text-amber-700" : "text-ink-muted"}>
                  {r.openSnags}
                </TD>
                <TD>
                  <PossessionStatusChip status={r.status} />
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>
      <ul className="space-y-3 md:hidden">
        {d.rows.map((r) => (
          <li key={r.bookingId}>
            <Link
              href={`/bookings/${r.bookingId}`}
              className="focus-visible:ring-brand-600 block rounded-[var(--radius-card)] border border-white/70 bg-white p-4 focus-visible:ring-2 focus-visible:outline-none"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-brand-900 font-medium">{r.buyerName}</p>
                  <p className="text-ink-muted text-[12px]">
                    {[r.projectName, r.unitNumber].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <PossessionStatusChip status={r.status} />
              </div>
              <p className="text-ink-soft mt-2 flex flex-wrap gap-x-3 text-[13px]">
                <span>{r.possessionOn ? formatDate(r.possessionOn) : "—"}</span>
                <DaysLeft days={r.daysLeft} />
                <span>
                  {t("checklist")} {r.progress.done}/{r.progress.total}
                </span>
                {r.openSnags ? (
                  <span className="font-semibold text-amber-700">
                    {t("snags")} {r.openSnags}
                  </span>
                ) : null}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
