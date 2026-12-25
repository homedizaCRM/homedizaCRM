import {
  AlertTriangle,
  CalendarClock,
  CircleCheck,
  KeyRound,
  Wrench,
  FileClock,
  Handshake,
  IndianRupee,
  Landmark,
  Receipt,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getTenantContext } from "@/server/context";
import { can } from "@/server/policy";
import { BookingStageChip, InvoiceStatusChip } from "@/components/bookings/chips";
import { BookingSearch } from "@/components/bookings/booking-search";
import { CommissionRules, NewBookingButton } from "@/components/bookings/booking-forms";
import { CollectionsBoard } from "@/components/bookings/collections";
import { LoanDesk } from "@/components/bookings/loans";
import { PossessionBoard } from "@/components/bookings/possession-board";
import { possessionListQuery } from "@/server/queries/possession";
import { DESK_VIEWS } from "@/lib/loans";
import { PartnerPayouts } from "@/components/channel/channel-partners";
import { EmptyState, KpiCard, PageHeader } from "@/components/crm/blocks";
import { StatusChip } from "@/components/crm/status-chip";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { load } from "@/server/ops/page";
import {
  bookingList,
  bookingOptions,
  commissionRuleList,
  invoiceList,
} from "@/server/queries/bookings";
import { channelPayoutList } from "@/server/queries/channel-partners";
import { collectionsQuery } from "@/server/queries/collections";
import { loanDeskQuery } from "@/server/queries/loans";
import { cn } from "@/lib/cn";
import { financialYear, formatDate, formatINR, istDateKey } from "@/lib/format";
import { isUuid } from "@/lib/uuid";

export const metadata = { title: "Bookings" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const STAGES = [
  "tentative",
  "booked",
  "agreement",
  "loan",
  "registered",
  "possession",
  "cancelled",
] as const;

export default async function BookingsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const t = await getTranslations("bookings");
  const tr = await getTranslations("referrals");
  const today = istDateKey(new Date());
  // The list and the form options at once (the options need only the permission, not the list).
  const ctx = await load(() => getTenantContext());
  const [list, options] = await Promise.all([
    load(() =>
      bookingList.run({
        stage: STAGES.find((s) => s === sp.stage) ?? "active",
        ...(one(sp.q) ? { q: one(sp.q).slice(0, 80) } : {}),
      }),
    ),
    can(ctx, "booking.manage") ? load(() => bookingOptions.run({})) : Promise.resolve(null),
  ]);
  const tabs = [
    "bookings",
    "loans",
    "possession",
    ...(list.can.invoices ? (["invoices", "collections"] as const) : []),
    ...(list.can.payouts ? (["payouts"] as const) : []),
    "rules",
  ] as const;
  const tab = tabs.find((x) => x === sp.tab) ?? "bookings";
  const prefillLead = isUuid(one(sp.lead)) ? one(sp.lead) : undefined;
  const prefillUnit = isUuid(one(sp.unit)) ? one(sp.unit) : undefined;

  const nav = (
    <nav
      aria-label={t("title")}
      className="glass-inset mb-5 inline-flex max-w-full overflow-x-auto rounded-full p-1"
    >
      {tabs.map((k) => (
        <Link
          key={k}
          href={k === "bookings" ? "/bookings" : `/bookings?tab=${k}`}
          aria-current={k === tab ? "page" : undefined}
          className={cn(
            "focus-visible:ring-brand-600 inline-flex h-10 min-w-24 shrink-0 items-center justify-center rounded-full px-4 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
            k === tab ? "bg-brand-900 text-white shadow" : "text-ink-soft hover:text-brand-900",
          )}
        >
          {t(`tabs.${k}`)}
        </Link>
      ))}
      {list.can.referralRewards ? (
        <Link
          href="/leads/referrals"
          data-testid="bookings-referral-rewards"
          className="focus-visible:ring-brand-600 text-ink-soft hover:text-brand-900 inline-flex h-10 shrink-0 items-center justify-center rounded-full px-4 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
        >
          {tr("bookingsLink")}
        </Link>
      ) : null}
    </nav>
  );

  const header = (
    <PageHeader
      title={t("title")}
      description={t("subtitle")}
      actions={
        options ? (
          <NewBookingButton
            options={options}
            today={today}
            leadId={prefillLead}
            unitId={prefillUnit}
            autoOpen={Boolean(prefillLead || prefillUnit)}
          />
        ) : undefined
      }
    />
  );

  const kpis = (
    <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <KpiCard
        label={t("kpi.bookings", { fy: list.fy })}
        value={list.kpi.bookings}
        icon={Handshake}
        hint={formatINR(list.kpi.agreementPaise)}
      />
      <KpiCard
        label={t("kpi.commission")}
        value={formatINR(list.kpi.commissionPaise)}
        icon={IndianRupee}
      />
      {list.kpi.receivablePaise !== null ? (
        <KpiCard
          label={t("kpi.receivable")}
          value={formatINR(list.kpi.receivablePaise)}
          icon={Receipt}
          hint={t("kpi.billed", { amount: formatINR(list.kpi.billedPaise ?? 0n) })}
        />
      ) : (
        <KpiCard
          label={t("kpi.agreement")}
          value={formatINR(list.kpi.agreementPaise)}
          icon={Wallet}
        />
      )}
      <KpiCard
        label={t("payments.title")}
        value={list.kpi.overduePayments}
        icon={AlertTriangle}
        hint={t("kpi.overdue", { n: list.kpi.overduePayments })}
      />
    </div>
  );

  if (tab === "invoices") {
    const status = (["open", "draft", "paid", "cancelled"] as const).find((s) => s === sp.status);
    const inv = await load(() => invoiceList.run({ status: status ?? "" }));
    const ti = await getTranslations("bookings.invoices");
    return (
      <>
        {header}
        {kpis}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {nav}
          <div className="mb-5 flex gap-1 text-[13px]">
            {(["", "open", "draft", "paid"] as const).map((s) => (
              <Link
                key={s || "all"}
                href={`/bookings?tab=invoices${s ? `&status=${s}` : ""}`}
                aria-current={(status ?? "") === s ? "page" : undefined}
                className={cn(
                  "inline-flex h-9 items-center rounded-full px-3",
                  (status ?? "") === s
                    ? "bg-brand-50 text-brand-900 font-medium"
                    : "text-ink-soft hover:text-brand-900",
                )}
              >
                {s === ""
                  ? ti("filterAll")
                  : s === "open"
                    ? ti("filterOpen")
                    : t(`invoiceStatus.${s}`)}
              </Link>
            ))}
          </div>
        </div>
        {!inv.rows.length ? (
          <EmptyState icon={Receipt} title={ti("empty")} />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <THead>
                  <tr>
                    <TH>{ti("col.number")}</TH>
                    <TH>{ti("col.billedTo")}</TH>
                    <TH>{ti("col.date")}</TH>
                    <TH>{ti("col.due")}</TH>
                    <TH className="text-right">{ti("col.total")}</TH>
                    <TH className="text-right">{ti("col.paid")}</TH>
                    <TH>{ti("col.status")}</TH>
                  </tr>
                </THead>
                <TBody>
                  {inv.rows.map((r) => (
                    <TR key={r.id}>
                      <TD>
                        <Link
                          href={`/bookings/invoices/${r.id}`}
                          className="tap-area text-brand-900 font-medium hover:underline"
                        >
                          {r.number ?? ti("draftNumber")}
                        </Link>
                      </TD>
                      <TD>{r.billedName}</TD>
                      <TD className="whitespace-nowrap">
                        {r.invoiceDate ? formatDate(r.invoiceDate) : "—"}
                      </TD>
                      <TD className="whitespace-nowrap">
                        {r.dueDate ? formatDate(r.dueDate) : "—"}
                      </TD>
                      <TD className="text-price text-right font-semibold whitespace-nowrap">
                        {formatINR(r.totalPaise)}
                      </TD>
                      <TD className="text-right whitespace-nowrap">{formatINR(r.settledPaise)}</TD>
                      <TD>
                        <InvoiceStatusChip status={r.status} overdue={r.overdue} />
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
            <ul className="grid gap-3 md:hidden">
              {inv.rows.map((r) => (
                <li key={r.id}>
                  <Link
                    href={`/bookings/invoices/${r.id}`}
                    className="glass-shine lift block rounded-[var(--radius-card)] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-brand-900 font-semibold">
                        {r.number ?? ti("draftNumber")}
                      </span>
                      <InvoiceStatusChip status={r.status} overdue={r.overdue} />
                    </div>
                    <p className="text-ink-soft mt-1 text-[13px]">{r.billedName}</p>
                    <p className="text-price mt-2 text-[17px] font-semibold">
                      {formatINR(r.totalPaise)}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </>
    );
  }

  if (tab === "collections") {
    const [data, tc] = await Promise.all([
      load(() => collectionsQuery.run({})),
      getTranslations("collections"),
    ]);
    return (
      <>
        {header}
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiCard
            label={tc("kpi.outstanding")}
            value={formatINR(data.outstandingPaise)}
            icon={Receipt}
            hint={tc("invoiceCount", { n: data.invoices.length })}
          />
          <KpiCard
            label={tc("kpi.overdue")}
            value={formatINR(data.overduePaise)}
            icon={AlertTriangle}
          />
          <KpiCard
            label={tc("kpi.unbilled")}
            value={formatINR(data.unbilledPaise)}
            icon={FileClock}
          />
          <KpiCard
            label={tc("kpi.collected", { fy: data.tds.fy })}
            value={formatINR(data.tds.collectedThisYearPaise)}
            icon={IndianRupee}
            hint={tc("kpi.tds", { amount: formatINR(data.tds.tdsThisYearPaise) })}
          />
        </div>
        {nav}
        <CollectionsBoard data={data} />
      </>
    );
  }

  if (tab === "possession") {
    const [data, tp] = await Promise.all([
      load(() => possessionListQuery.run({})),
      getTranslations("possession.list"),
    ]);
    return (
      <>
        {header}
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiCard label={tp("kpi.due")} value={data.kpis.due} icon={KeyRound} />
          <KpiCard label={tp("kpi.week")} value={data.kpis.week} icon={CalendarClock} />
          <KpiCard label={tp("kpi.snags")} value={data.kpis.snags} icon={Wrench} />
          <KpiCard label={tp("kpi.handed")} value={data.kpis.handed} icon={CircleCheck} />
        </div>
        {nav}
        <PossessionBoard d={data} />
      </>
    );
  }

  if (tab === "loans") {
    const show = DESK_VIEWS.find((v) => v === sp.show) ?? "open";
    const [data, tl] = await Promise.all([
      load(() => loanDeskQuery.run({ show })),
      getTranslations("loans"),
    ]);
    return (
      <>
        {header}
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiCard
            label={tl("kpi.open")}
            value={data.kpis.open}
            icon={Landmark}
            hint={tl("kpi.due", { n: data.kpis.due })}
          />
          <KpiCard
            label={tl("kpi.awaiting")}
            value={formatINR(data.kpis.awaiting)}
            icon={FileClock}
          />
          <KpiCard
            label={tl("kpi.disbursed", { fy: financialYear(new Date()) })}
            value={formatINR(data.kpis.disbursedFy)}
            icon={IndianRupee}
          />
          <KpiCard label={tl("kpi.fees")} value={formatINR(data.kpis.feesDue)} icon={Wallet} />
        </div>
        {nav}
        <nav aria-label={tl("desk.filter")} className="mb-4 flex flex-wrap gap-2">
          {DESK_VIEWS.map((v) => (
            <Link
              key={v}
              href={v === "open" ? "/bookings?tab=loans" : `/bookings?tab=loans&show=${v}`}
              aria-current={v === show ? "page" : undefined}
              className={cn(
                "focus-visible:ring-brand-600 inline-flex min-h-10 items-center rounded-full border px-4 text-[13px] font-medium focus-visible:ring-2 focus-visible:outline-none",
                v === show
                  ? "bg-brand-900 border-brand-900 text-white"
                  : "border-line text-ink-soft hover:text-brand-900 bg-white/70",
              )}
            >
              {tl(`desk.show.${v}`)}
            </Link>
          ))}
        </nav>
        <LoanDesk data={data} today={today} />
      </>
    );
  }

  if (tab === "payouts") {
    const [data, tp] = await Promise.all([
      load(() => channelPayoutList.run({})),
      getTranslations("channel.payouts"),
    ]);
    return (
      <>
        {header}
        <div className="mb-6 grid grid-cols-2 gap-3">
          <KpiCard label={tp("due")} value={formatINR(data.totals.duePaise)} icon={Wallet} />
          <KpiCard
            label={tp("paidYear", { fy: financialYear(new Date()) })}
            value={formatINR(data.totals.paidThisYearPaise)}
            icon={IndianRupee}
          />
        </div>
        {nav}
        <PartnerPayouts data={data} />
      </>
    );
  }

  if (tab === "rules") {
    const rules = await load(() => commissionRuleList.run({}));
    return (
      <>
        {header}
        {nav}
        <CommissionRules data={rules} today={today} />
      </>
    );
  }

  const stage = one(sp.stage);
  return (
    <>
      {header}
      {kpis}
      {nav}
      <BookingSearch
        q={one(sp.q)}
        stage={STAGES.find((s) => s === stage) ?? ""}
        stages={[...STAGES]}
      />
      {!list.rows.length ? (
        <EmptyState icon={Handshake} title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <>
          <div className="hidden md:block">
            <Table>
              <THead>
                <tr>
                  <TH>{t("col.buyer")}</TH>
                  <TH>{t("col.unit")}</TH>
                  <TH>{t("col.bookedOn")}</TH>
                  <TH className="text-right">{t("col.value")}</TH>
                  <TH className="text-right">{t("col.commission")}</TH>
                  <TH>{t("col.collected")}</TH>
                  <TH>{t("col.stage")}</TH>
                </tr>
              </THead>
              <TBody>
                {list.rows.map((r) => (
                  <TR key={r.id}>
                    <TD>
                      <Link
                        href={`/bookings/${r.id}`}
                        className="tap-area text-brand-900 font-medium hover:underline"
                      >
                        {r.buyerName}
                      </Link>
                      <div className="text-ink-muted text-[12px]">{r.ownerName}</div>
                    </TD>
                    <TD>
                      {r.projectName ?? "—"}
                      {r.unitNumber ? (
                        <div className="text-ink-muted text-[12px]">
                          {r.towerName ? `${r.towerName} · ` : ""}
                          {r.unitNumber}
                        </div>
                      ) : null}
                    </TD>
                    <TD className="whitespace-nowrap">{formatDate(r.bookedOn)}</TD>
                    <TD className="text-price text-right font-semibold whitespace-nowrap">
                      {formatINR(r.agreementValuePaise)}
                    </TD>
                    <TD className="text-right whitespace-nowrap">{formatINR(r.commissionPaise)}</TD>
                    <TD className="text-[13px] whitespace-nowrap">
                      {r.scheduledPaise > 0n
                        ? t("collected", {
                            paid: formatINR(r.receivedPaise),
                            total: formatINR(r.scheduledPaise),
                          })
                        : "—"}
                      {r.overdue ? (
                        <StatusChip tone="rose" className="ml-2">
                          {t("overdueChip", { n: r.overdue })}
                        </StatusChip>
                      ) : null}
                    </TD>
                    <TD>
                      <BookingStageChip stage={r.stage} />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <ul className="grid gap-3 md:hidden">
            {list.rows.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/bookings/${r.id}`}
                  className="glass-shine lift block rounded-[var(--radius-card)] p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-brand-900 font-semibold">{r.buyerName}</span>
                    <BookingStageChip stage={r.stage} />
                  </div>
                  <p className="text-ink-soft mt-1 text-[13px]">
                    {[r.projectName, r.unitNumber].filter(Boolean).join(" · ")} ·{" "}
                    {formatDate(r.bookedOn)}
                  </p>
                  <div className="mt-2 flex items-baseline justify-between">
                    <span className="text-price text-[17px] font-semibold">
                      {formatINR(r.agreementValuePaise)}
                    </span>
                    {r.overdue ? (
                      <StatusChip tone="rose">{t("overdueChip", { n: r.overdue })}</StatusChip>
                    ) : null}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
