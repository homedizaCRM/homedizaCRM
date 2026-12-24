import { ArrowLeft, ExternalLink } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import {
  CommissionPanel,
  PaymentSchedule,
  StageStepper,
} from "@/components/bookings/booking-detail";
import { BuyerLinkPanel } from "@/components/buyer/buyer-portal";
import { BookingRemindersPanel } from "@/components/buyer/payment-reminders";
import { BookingPapersPanel } from "@/components/papers/papers";
import { bookingPapersQuery } from "@/server/queries/booking-papers";
import { CancelBookingButton, EditBookingButton } from "@/components/bookings/booking-forms";
import { BookingStageChip } from "@/components/bookings/chips";
import { HomeLoanPanel } from "@/components/bookings/loans";
import { PossessionPanel } from "@/components/bookings/possession";
import { possessionQuery } from "@/server/queries/possession";
import { PageHeader } from "@/components/crm/blocks";
import { CustomFieldsPanel } from "@/components/custom-fields/custom-fields-panel";
import { buttonVariants } from "@/components/ui/button";
import { Alert } from "@/components/ui/misc";
import { load } from "@/server/ops/page";
import { bookingDetail, bookingOptions } from "@/server/queries/bookings";
import { buyerLinkQuery } from "@/server/queries/buyer-portal";
import { bookingRemindersQuery } from "@/server/queries/payment-reminders";
import { bookingLoanQuery } from "@/server/queries/loans";
import { customPanel } from "@/server/queries/custom-fields";
import { formatDate, formatINR, istDateKey } from "@/lib/format";
import { isUuid } from "@/lib/uuid";

export const metadata = { title: "Booking" };

export default async function BookingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [d, custom, buyer, reminders, loan, papers, possession] = await Promise.all([
    load(() => bookingDetail.run({ id })),
    customPanel("booking", id),
    load(() => buyerLinkQuery.run({ bookingId: id })),
    load(() => bookingRemindersQuery.run({ bookingId: id })),
    load(() => bookingLoanQuery.run({ bookingId: id })),
    load(() => bookingPapersQuery.run({ bookingId: id })),
    load(() => possessionQuery.run({ bookingId: id })),
  ]);
  const t = await getTranslations("bookings");
  const b = d.booking;
  const members =
    d.can.manage && b.stage !== "cancelled"
      ? (await load(() => bookingOptions.run({}))).members
      : [];
  const today = istDateKey(new Date());
  const unit = [b.towerName, b.unitNumber].filter(Boolean).join(" · ");
  const rows: [string, React.ReactNode][] = [
    [t("detail.project"), b.projectName ?? "—"],
    [t("detail.developer"), b.developerName ?? "—"],
    [t("detail.unit"), unit || "—"],
    [t("detail.bookedOn"), formatDate(b.bookedOn)],
    [t("detail.owner"), b.ownerName ?? "—"],
    [
      t("detail.value"),
      <span key="v" className="text-price font-semibold">
        {formatINR(b.agreementValuePaise)}
      </span>,
    ],
    [t("detail.agreementOn"), b.agreementOn ? formatDate(b.agreementOn) : "—"],
    [t("detail.possessionOn"), b.possessionOn ? formatDate(b.possessionOn) : "—"],
    [
      t("detail.loan"),
      b.loanBank || b.loanAmountPaise !== null || b.loanStatus
        ? [
            b.loanBank,
            b.loanAmountPaise !== null ? formatINR(b.loanAmountPaise) : null,
            b.loanStatus ? t(`loanStatus.${b.loanStatus}`) : null,
          ]
            .filter(Boolean)
            .join(" · ")
        : t("detail.loanNone"),
    ],
  ];
  return (
    <>
      <Link
        href="/bookings"
        className="text-ink-soft hover:text-brand-900 mb-2 inline-flex h-10 items-center gap-1.5 text-[14px]"
      >
        <ArrowLeft className="size-4" aria-hidden /> {t("back")}
      </Link>
      <PageHeader
        eyebrow={t("detail.eyebrow")}
        title={b.buyerName}
        description={[b.projectName, unit].filter(Boolean).join(" · ")}
        actions={
          <>
            {d.can.openLead ? (
              <Link
                href={`/leads/${b.leadId}`}
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                <ExternalLink aria-hidden /> {t("detail.openLead")}
              </Link>
            ) : null}
            {d.can.manage && b.stage !== "cancelled" ? (
              <>
                <EditBookingButton
                  members={members}
                  b={{
                    bookingId: b.id,
                    agreementValuePaise: b.agreementValuePaise,
                    commissionBps: b.commissionBps,
                    bookedOn: b.bookedOn,
                    ownerId: b.ownerId,
                    notes: b.notes,
                    agreementOn: b.agreementOn,
                    possessionOn: b.possessionOn,
                    loanBank: b.loanBank,
                    loanAmountPaise: b.loanAmountPaise,
                    loanStatus: b.loanStatus,
                    hasLoanFile: !!loan.loan,
                  }}
                />
                <CancelBookingButton bookingId={b.id} />
              </>
            ) : null}
          </>
        }
      />
      {b.stage === "cancelled" ? (
        <Alert tone="error" className="mb-5">
          <BookingStageChip stage="cancelled" />{" "}
          {t("detail.cancelledOn", { reason: b.cancelReason ?? "" })}
        </Alert>
      ) : (
        <section className="glass-shine mb-5 rounded-[var(--radius-card)] p-5">
          <h2 className="text-ink-muted mb-3 text-[13px] font-medium">{t("detail.stageTitle")}</h2>
          {b.stage === "tentative" ? (
            <Alert tone="info" className="mb-4">
              {t("detail.tentativeNote")}
            </Alert>
          ) : null}
          <StageStepper bookingId={b.id} stage={b.stage} canManage={d.can.manage} />
        </section>
      )}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-5">
          <PaymentSchedule
            bookingId={b.id}
            payments={d.payments}
            stages={d.stages}
            canManage={d.can.manage && b.stage !== "cancelled"}
            today={today}
          />
          {b.stage !== "cancelled" && b.stage !== "tentative" ? (
            <PossessionPanel d={possession} today={today} />
          ) : null}
          <BookingPapersPanel d={papers} />
          <HomeLoanPanel
            d={loan}
            bookingId={b.id}
            cancelled={b.stage === "cancelled"}
            today={today}
          />
          <section className="glass-shine rounded-[var(--radius-card)] p-5">
            <h2 className="text-brand-900 mb-2 text-xl font-semibold tracking-tight">
              {t("detail.summary")}
            </h2>
            <dl className="divide-line divide-y">
              {rows.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[minmax(0,9rem)_1fr] gap-3 py-2 text-[14px]">
                  <dt className="text-ink-muted">{k}</dt>
                  <dd className="text-ink">{v}</dd>
                </div>
              ))}
              {b.notes ? (
                <div className="grid grid-cols-[minmax(0,9rem)_1fr] gap-3 py-2 text-[14px]">
                  <dt className="text-ink-muted">{t("detail.notes")}</dt>
                  <dd className="text-ink whitespace-pre-line">{b.notes}</dd>
                </div>
              ) : null}
            </dl>
          </section>
        </div>
        <aside className="order-first lg:sticky lg:top-20 lg:order-none lg:self-start">
          <CommissionPanel d={d} />
          <BuyerLinkPanel d={buyer} className="mt-4" />
          <BookingRemindersPanel d={reminders} className="mt-4" />
          {custom ? (
            <CustomFieldsPanel entity="booking" id={b.id} data={custom} className="mt-4" />
          ) : null}
        </aside>
      </div>
    </>
  );
}
