import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { CostSheet } from "@/components/quotes/cost-sheet";
import { QuoteStatusChip } from "@/components/quotes/lead-quotes";
import { QuoteActions } from "@/components/quotes/quote-actions";
import { load } from "@/server/ops/page";
import { quoteDetailQuery } from "@/server/queries/quotes";
import { formatArea, formatDate, formatDateTime } from "@/lib/format";
import { isUuid } from "@/lib/uuid";

export const metadata = { title: "Quote" };

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const d = await load(() => quoteDetailQuery.run({ quoteId: id }));
  const t = await getTranslations("quotes");
  const q = d.quote;
  const unit = [q.unit.projectName ?? q.unit.society, q.unit.towerName, q.unit.unitNumber]
    .filter(Boolean)
    .join(" · ");
  const facts: [string, string][] = [
    [t("detail.flat"), unit || "—"],
    [t("detail.size"), q.unit.bhk ? t("bhk", { n: q.unit.bhk }) : "—"],
    [
      t("detail.area"),
      [
        q.unit.carpetSqft ? t("detail.carpet", { area: formatArea(q.unit.carpetSqft) }) : null,
        q.unit.superSqft ? t("detail.super", { area: formatArea(q.unit.superSqft) }) : null,
      ]
        .filter(Boolean)
        .join(" · ") || "—",
    ],
    [t("detail.floor"), q.unit.floor !== null ? String(q.unit.floor) : "—"],
    [t("detail.rera"), q.unit.reraNumber ?? "—"],
    [t("detail.validTill"), formatDate(q.validTill)],
    [t("detail.made"), `${formatDate(q.createdAt)} · ${q.createdByName ?? "—"}`],
    [t("detail.sent"), q.sentAt ? formatDateTime(q.sentAt) : t("detail.notSent")],
    [
      t("detail.views"),
      q.viewCount
        ? t("detail.viewed", { n: q.viewCount, at: formatDateTime(q.lastViewedAt!) })
        : t("detail.notViewed"),
    ],
  ];
  return (
    <>
      <Link
        href={`/leads/${q.leadId}`}
        className="text-ink-soft hover:text-brand-900 mb-4 inline-flex min-h-10 items-center gap-1.5 text-[14px]"
      >
        <ArrowLeft className="size-4" aria-hidden /> {t("detail.back", { name: d.buyerName })}
      </Link>
      <PageHeader eyebrow={t("detail.eyebrow")} title={q.number} description={d.buyerName} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="glass-shine space-y-4 rounded-[var(--radius-card)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-brand-900 text-xl font-semibold tracking-tight">
              {t("detail.sheet")}
            </h2>
            <QuoteStatusChip status={q.status} expired={q.expired} />
          </div>
          <CostSheet b={q.breakdown} />
          {q.note ? (
            <p className="glass-inset text-ink-soft rounded-2xl px-4 py-3 text-[14px]">{q.note}</p>
          ) : null}
          <p className="text-ink-muted text-[12px]">{t("disclaimer")}</p>
        </section>
        <aside className="space-y-4">
          <QuoteActions d={d} />
          <section className="glass-shine rounded-[var(--radius-card)] p-5">
            <dl className="divide-line/70 divide-y text-[14px]">
              {facts.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[minmax(0,8rem)_1fr] gap-3 py-2">
                  <dt className="text-ink-muted">{k}</dt>
                  <dd className="text-ink min-w-0 break-words">{v}</dd>
                </div>
              ))}
            </dl>
          </section>
        </aside>
      </div>
    </>
  );
}
