import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { InvoiceStatusChip } from "@/components/bookings/chips";
import {
  InvoiceDraftEditor,
  InvoicePayments,
  InvoiceTotals,
  PdfLink,
} from "@/components/bookings/invoice-view";
import { PageHeader } from "@/components/crm/blocks";
import { Alert } from "@/components/ui/misc";
import { load } from "@/server/ops/page";
import { invoiceDetail } from "@/server/queries/bookings";
import { invoiceFollowupsQuery } from "@/server/queries/collections";
import { InvoiceFollowups } from "@/components/bookings/collections";
import { formatDate, formatINRFull, istDateKey } from "@/lib/format";
import { GST_STATE_CODES } from "@/lib/gst";
import { amountInWords } from "@/lib/invoice";
import { isUuid } from "@/lib/uuid";

export const metadata = { title: "Invoice" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const d = await load(() => invoiceDetail.run({ id }));
  // M22: collection follow-ups, for invoice staff only.
  const followups =
    d.can.collections && d.invoice.status !== "draft"
      ? await load(() => invoiceFollowupsQuery.run({ invoiceId: id }))
      : null;
  const t = await getTranslations("bookings.invoice");
  const inv = d.invoice;
  const today = istDateKey(new Date());
  const overdue =
    (inv.status === "issued" || inv.status === "part_paid") && !!inv.dueDate && inv.dueDate < today;
  const state = (c: string) => `${GST_STATE_CODES[c] ?? c} (${c})`;
  const back = inv.bookingId
    ? `/bookings/${inv.bookingId}`
    : inv.leaseId
      ? "/inventory?tab=leases"
      : "/bookings?tab=invoices";
  return (
    <>
      <Link
        href={back}
        className="text-ink-soft hover:text-brand-900 mb-2 inline-flex h-10 items-center gap-1.5 text-[14px]"
      >
        <ArrowLeft className="size-4" aria-hidden />{" "}
        {inv.leaseId ? t("backToLeases") : t("backToBooking")}
      </Link>
      <PageHeader
        eyebrow={t("eyebrow")}
        title={inv.number ?? t("draftTitle")}
        description={inv.billedName}
        actions={
          <>
            <InvoiceStatusChip status={inv.status} overdue={overdue} />
            <PdfLink invoiceId={inv.id} />
          </>
        }
      />
      {inv.status === "draft" && d.can.manage ? (
        <>
          {!d.firm.gstin && inv.gstBps > 0 ? (
            <Alert tone="info" className="mb-4">
              {t("firmGstinMissing")}
            </Alert>
          ) : null}
          <InvoiceDraftEditor d={d} today={today} />
        </>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <section className="glass-shine rounded-[var(--radius-card)] p-5">
            {inv.status === "cancelled" ? (
              <Alert tone="error" className="mb-4">
                {t("cancelledNote", { reason: inv.cancelReason ?? "" })}
              </Alert>
            ) : null}
            <dl className="mb-5 grid gap-x-6 gap-y-2 text-[14px] sm:grid-cols-2">
              {(
                [
                  [t("billedName"), inv.billedName],
                  [t("billedGstin"), inv.billedGstin ?? "—"],
                  [t("billedState"), state(inv.billedStateCode)],
                  [t("placeOfSupply"), state(inv.placeOfSupply)],
                  [t("invoiceDate"), inv.invoiceDate ? formatDate(inv.invoiceDate) : "—"],
                  [t("dueDate"), inv.dueDate ? formatDate(inv.dueDate) : "—"],
                  [t("sac"), inv.sac],
                ] as const
              ).map(([k, v]) => (
                <div key={k}>
                  <dt className="text-ink-muted text-[12px]">{k}</dt>
                  <dd className="text-ink">{v}</dd>
                </div>
              ))}
            </dl>
            <ul className="divide-line mb-4 divide-y border-y border-[var(--color-line)]">
              {d.lines.map((l) => (
                <li key={l.id} className="flex justify-between gap-4 py-2.5 text-[14px]">
                  <span className="text-ink">{l.description}</span>
                  <span className="text-ink font-medium tabular-nums">
                    {formatINRFull(l.amountPaise, { paise: true })}
                  </span>
                </li>
              ))}
            </ul>
            <InvoiceTotals
              taxable={inv.taxablePaise}
              cgst={inv.cgstPaise}
              sgst={inv.sgstPaise}
              igst={inv.igstPaise}
              total={inv.totalPaise}
              gstBps={inv.gstBps}
            />
            <p className="text-ink-muted mt-4 text-[13px]">{amountInWords(inv.totalPaise)}</p>
            {inv.notes ? <p className="text-ink-soft mt-3 text-[13px]">{inv.notes}</p> : null}
          </section>
          {inv.status !== "draft" ? (
            <aside className="lg:sticky lg:top-20 lg:self-start">
              <InvoicePayments d={d} today={today} />
              {followups ? (
                <InvoiceFollowups
                  data={followups}
                  invoiceId={inv.id}
                  number={inv.number}
                  today={today}
                  open={inv.status === "issued" || inv.status === "part_paid"}
                />
              ) : null}
            </aside>
          ) : null}
        </div>
      )}
    </>
  );
}
