import {
  Building2,
  CalendarCheck2,
  IndianRupee,
  MapPinned,
  Phone,
  Plus,
  Search,
  UsersRound,
} from "lucide-react";
import { getTranslations } from "next-intl/server";
import { EmptyState, KpiCard, PageHeader, SectionTitle } from "@/components/crm/blocks";
import { PerSqftText, PriceText } from "@/components/crm/price";
import { ProjectCard } from "@/components/crm/project-card";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { FollowupSamples, VisitDaySamples } from "@/components/design/followup-samples";
import { DigestSample } from "@/components/today/digest";
import { CalendarSample } from "@/components/visits/calendar-link";
import { HandoverSample } from "@/components/team/handover";
import { DuplicatesSample } from "@/components/leads/duplicates";
import { WinbackSample } from "@/components/winback/winback";
import { PriceNewsSample } from "@/components/price-news/price-news";
import { OverviewSample } from "@/components/overview/overview";
import { HeroBand, Initials, TargetBar, ValueBar } from "@/components/analytics/blocks";
import { LeadPulseCard } from "@/components/leads/lead-pulse";
import { SourceQualitySample } from "@/components/reports/source-quality";
import { ReferralsSample } from "@/components/referrals/referrals";
import { FailedMessages } from "@/components/today/failed-messages";
import { RunStatusChip } from "@/components/settings/workflows";
import { HoldRequestChip, PartnerStatusChip } from "@/components/inventory/sharing";
import { ResaleSample } from "@/components/inventory/resale";
import { FinanceSample } from "@/components/finance/expenses";
import { PaymentStateChip } from "@/components/buyer/buyer-view";
import { PayoutStatusChip, RegistrationChip } from "@/components/channel/channel-partners";
import { InventorySamples } from "@/components/design/inventory-samples";
import { BookingSamples } from "@/components/design/booking-samples";
import { AgeChip, AgeingTiles } from "@/components/bookings/collections";
import { IncentiveStatusChip, Progress } from "@/components/team/team";
import { CampaignStatusChip, ChannelLabel, ReachCard } from "@/components/campaigns/campaigns";
import { LoanStatusChip } from "@/components/bookings/loans";
import { ReportSamples } from "@/components/design/report-samples";
import { MatchingSamples } from "@/components/design/matching-samples";
import { RentalSamples } from "@/components/design/rental-samples";
import { InboundSamples } from "@/components/design/inbound-samples";
import { InteractiveSamples } from "@/components/design/interactive";
import { LeadSamples } from "@/components/design/lead-samples";
import { PrivacySamples } from "@/components/design/privacy-samples";
import { BillingSamples } from "@/components/design/billing-samples";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert, Avatar, Kbd, Skeleton } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import {
  formatDate,
  formatDateTime,
  formatINR,
  formatINRFull,
  formatPerSqft,
  formatPriceRange,
  financialYear,
} from "@/lib/format";
import { maskPhone } from "@/lib/phone";
import { buildQuote } from "@/lib/quotes";
import { CostSheet } from "@/components/quotes/cost-sheet";
import { QuoteStatusChip } from "@/components/quotes/lead-quotes";
import { InboxBubblesDemo } from "@/components/inbox/inbox";
import { ListingChipsDemo } from "@/components/inventory/portals";
import { PaperStatusChip } from "@/components/papers/papers";
import { EoiStatusChip, LeadEoisCard } from "@/components/inventory/eoi";
import { BucketChip } from "@/components/calls/call-queue";
import { StageChip, StageProgress, UpdateCard } from "@/components/inventory/construction";
import { DaysLeft, PossessionPanel, PossessionStatusChip } from "@/components/bookings/possession";
import { ScoreChip } from "@/components/scores/score";

export const metadata = { title: "Design system" };

const cr = (n: number) => BigInt(Math.round(n * 1e9));
const lakh = (n: number) => BigInt(Math.round(n * 1e7));

const BRAND = [
  ["50", "#EFF6F2"],
  ["100", "#DDEEE6"],
  ["200", "#C3E3D4"],
  ["500", "#3C9A7F"],
  ["600", "#1F7A63"],
  ["700", "#17614F"],
  ["800", "#0F4C42"],
  ["900", "#0B3D35"],
  ["950", "#072A24"],
] as const;
const ACCENTS = [
  ["mint", "#A7D7C2", "Highlights, active nav, hover on dark"],
  ["ivory", "#F6F8F5", "Page background"],
  ["ink", "#1F2937", "Body text"],
  ["ink-soft", "#4B5563", "Secondary text"],
  ["ink-muted", "#6B7280", "Meta text"],
  ["line", "#E5E7EB", "Borders"],
  ["whatsapp", "#1FAF38", "WhatsApp actions only"],
] as const;
const CHIPS: [ChipTone, string][] = [
  ["emerald", "Available · Won"],
  ["amber", "Hold · Follow-up due"],
  ["orange", "Hot"],
  ["rose", "Lost · Overdue"],
  ["sky", "New"],
  ["violet", "Site visit"],
];

function Section({
  title,
  children,
  id,
}: {
  title: string;
  children: React.ReactNode;
  id: string;
}) {
  return (
    <section aria-labelledby={id} className="space-y-4">
      <SectionTitle>
        <span id={id}>{title}</span>
      </SectionTitle>
      {children}
    </section>
  );
}

export default async function DesignPage() {
  const t = await getTranslations("design");
  const sample = {
    id: "sample",
    name: "Sabarmati Skyline",
    locality: "Motera",
    city: "Ahmedabad",
    developerName: "Riverfront Developers",
    status: "under_construction" as const,
    bhkOptions: [3, 4],
    minPricePaise: cr(1.85),
    maxPricePaise: cr(2.72),
    possessionDate: "2028-06-30",
    reraNumber: "PR/GJ/AHMEDABAD/AUDA/RAA01234/2025",
  };
  return (
    <div className="app-backdrop min-h-dvh">
      <header className="glass-dark px-6 py-10 text-white sm:px-10">
        <p className="text-mint text-[12px] font-medium tracking-widest uppercase">
          Find It, Make It Yours
        </p>
        <h1 className="mt-2 text-[32px] font-semibold tracking-tight text-white">{t("title")}</h1>
        <p className="mt-1 max-w-2xl text-[15px] text-white/75">{t("body")}</p>
      </header>
      <main className="mx-auto max-w-6xl space-y-12 px-4 py-10 sm:px-8">
        <Section title="Colour · brand green" id="c-brand">
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-9">
            {BRAND.map(([k, hex]) => (
              <div
                key={k}
                className="border-line overflow-hidden rounded-[var(--radius-media)] border bg-white"
              >
                <div className="h-16" style={{ background: hex }} />
                <div className="p-2 text-[12px]">
                  <div className="font-medium">
                    brand-{k}
                    {k === "900" ? " ★" : ""}
                  </div>
                  <div className="text-ink-muted font-mono">{hex}</div>
                </div>
              </div>
            ))}
          </div>
          <p className="text-ink-muted text-[12px]">
            ★ brand-900 is the primary colour and theme-color. Prices use it too.
          </p>
        </Section>

        <Section title="Colour · accents and text" id="c-accent">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {ACCENTS.map(([k, hex, use]) => (
              <div
                key={k}
                className="border-line flex items-center gap-3 rounded-[var(--radius-media)] border bg-white p-3"
              >
                <span
                  className="border-line size-10 shrink-0 rounded-xl border"
                  style={{ background: hex }}
                />
                <div className="text-[12px]">
                  <div className="font-medium">
                    {k} <span className="text-ink-muted font-mono">{hex}</span>
                  </div>
                  <div className="text-ink-muted">{use}</div>
                </div>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Type · Poppins (ss01)" id="type">
          <Card>
            <CardBody className="space-y-3">
              <p className="text-brand-900 text-[30px] font-semibold tracking-tight">
                Page title 30 / semibold
              </p>
              <p className="text-brand-900 text-xl font-semibold tracking-tight">
                Section title · text-xl
              </p>
              <p className="text-body">
                Body 15px. Short, plain and friendly copy: “Find It, Make It Yours”.
              </p>
              <p className="text-meta text-ink-muted">
                Meta 12px · 18 Dec 2026 · Motera, Ahmedabad
              </p>
              <p className="text-kpi text-price font-semibold">
                ₹1.85 – 2.72 Cr{" "}
                <span className="text-ink-muted text-[13px] font-normal">
                  KPI and prices · 22px
                </span>
              </p>
              <p className="text-ink-soft text-[14px]">
                Weights: <span className="font-normal">400</span> ·{" "}
                <span className="font-medium">500</span> ·{" "}
                <span className="font-semibold">600</span> · <span className="font-bold">700</span>
              </p>
            </CardBody>
          </Card>
        </Section>

        <Section title="India formats" id="fmt">
          <Table>
            <THead>
              <tr>
                <TH>Helper</TH>
                <TH>Output</TH>
              </tr>
            </THead>
            <TBody>
              {[
                ["formatINR(96 lakh)", formatINR(lakh(96))],
                ["formatINR(1.85 crore)", formatINR(cr(1.85))],
                ["formatPriceRange", formatPriceRange(cr(1.85), cr(2.72))],
                ["formatPriceRange (L → Cr)", formatPriceRange(lakh(96), cr(1.2))],
                ["formatPerSqft", formatPerSqft(599_300n)],
                ["formatINRFull (invoices)", formatINRFull(cr(1.85))],
                ["formatDate (Asia/Kolkata)", formatDate("2026-12-18T10:00:00Z")],
                ["formatDateTime", formatDateTime("2026-12-18T10:00:00Z")],
                ["financialYear", financialYear("2026-12-18T10:00:00Z")],
                ["maskPhone", maskPhone("+919876543221")],
              ].map(([k, v]) => (
                <TR key={k}>
                  <TD className="font-mono text-[13px]">{k}</TD>
                  <TD className="font-medium">{v}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Section>

        <Section title="Surfaces and shape" id="surf">
          <div className="grid gap-4 md:grid-cols-4">
            <div className="glass-shine rounded-[var(--radius-card)] p-5">
              <p className="font-medium">glass-shine</p>
              <p className="text-ink-muted text-[12px]">Cards and panels · 22px</p>
            </div>
            <div className="glass-inset rounded-[var(--radius-card)] p-5">
              <p className="font-medium">glass-inset</p>
              <p className="text-ink-muted text-[12px]">Inputs and sub-panels</p>
            </div>
            <div className="glass-green rounded-[var(--radius-card)] p-5 text-white">
              <p className="font-medium">glass-green</p>
              <p className="text-[12px] text-white/70">Heroes and top bar</p>
            </div>
            <div className="glass-dark rounded-[var(--radius-card)] p-5 text-white">
              <p className="font-medium">glass-dark</p>
              <p className="text-[12px] text-white/70">Sidebar · brand-800 → 950</p>
            </div>
          </div>
          <div className="text-ink-muted flex flex-wrap items-center gap-4 text-[12px]">
            <span className="border-line inline-flex size-16 items-center justify-center rounded-[var(--radius-card)] border bg-white">
              22px card
            </span>
            <span className="border-line inline-flex size-16 items-center justify-center rounded-[var(--radius-media)] border bg-white">
              16px media
            </span>
            <span className="border-line inline-flex h-10 items-center rounded-xl border bg-white px-3">
              12px control
            </span>
            <span className="border-line inline-flex h-8 items-center rounded-full border bg-white px-3">
              pill
            </span>
            <span className="surface-solid inline-flex h-16 items-center rounded-[var(--radius-card)] px-4">
              surface-solid (long tables, no blur)
            </span>
          </div>
        </Section>

        <Section title="Buttons" id="btn">
          <div className="flex flex-wrap items-center gap-3">
            <Button>
              <Plus aria-hidden /> Primary
            </Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="outline">Outline</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger">Danger</Button>
            <Button variant="whatsapp">WhatsApp</Button>
            <Button loading>Saving</Button>
            <Button size="sm">Small</Button>
            <Button size="lg">Large</Button>
            <Button size="icon" variant="secondary" aria-label="Call">
              <Phone aria-hidden />
            </Button>
            <span className="glass-dark inline-flex rounded-xl p-2">
              <Button variant="onDark">On dark</Button>
            </span>
          </div>
          <p className="text-ink-muted text-[12px]">
            Buttons press to 0.98. Focus shows ring-2 brand-600; tab through to check.
          </p>
        </Section>

        <Section title="Status chips" id="chips">
          <div className="flex flex-wrap gap-2">
            {CHIPS.map(([tone, label]) => (
              <StatusChip key={tone} tone={tone}>
                {label}
              </StatusChip>
            ))}
            <StatusChip tone="neutral">Neutral</StatusChip>
          </div>
        </Section>

        <Section title="Forms" id="forms">
          <Card>
            <CardBody className="grid gap-4 sm:grid-cols-2">
              <Field label="Buyer name" htmlFor="d-name">
                <Input id="d-name" placeholder="Asha Patel" />
              </Field>
              <Field label="Budget" htmlFor="d-budget" hint="Lakh or crore, e.g. 1.2 Cr">
                <Input id="d-budget" placeholder="₹96 L" />
              </Field>
              <Field label="Property type" htmlFor="d-type">
                <Select id="d-type">
                  <option>Apartment</option>
                  <option>Villa</option>
                </Select>
              </Field>
              <Field label="Phone" htmlFor="d-phone" error="Enter a 10-digit mobile number">
                <Input id="d-phone" aria-invalid defaultValue="98765" />
              </Field>
              <Field label="Notes" htmlFor="d-notes" className="sm:col-span-2">
                <Textarea id="d-notes" placeholder="Prefers east facing, near metro" />
              </Field>
              <div className="relative sm:col-span-2">
                <Search className="text-ink-muted absolute top-3 left-3 size-4" aria-hidden />
                <Input
                  aria-label="Search"
                  className="pl-9"
                  placeholder="Search leads, units and projects"
                />
                <span className="absolute top-2.5 right-3">
                  <Kbd>Ctrl K</Kbd>
                </span>
              </div>
            </CardBody>
          </Card>
          <div className="grid gap-2 sm:grid-cols-3">
            <Alert tone="info">Code sent to your email.</Alert>
            <Alert tone="success">Saved</Alert>
            <Alert tone="error">That code didn&apos;t work.</Alert>
          </div>
        </Section>

        <Section title="Cards, prices and KPIs" id="cards">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard label="New leads today" value="18" hint="+4 vs yesterday" icon={UsersRound} />
            <KpiCard label="Site visits today" value="6" icon={MapPinned} />
            <KpiCard label="Bookings this month" value="3" icon={CalendarCheck2} />
            <KpiCard label="Brokerage due" value={formatINR(lakh(12.4))} icon={IndianRupee} />
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <ProjectCard p={sample} />
            <Card interactive>
              <CardHeader>
                <div>
                  <CardTitle>Card title</CardTitle>
                  <CardDescription>glass-shine card that lifts on hover</CardDescription>
                </div>
              </CardHeader>
              <CardBody className="space-y-1">
                <PriceText min={lakh(96)} max={cr(1.2)} />
                <div>
                  <PerSqftText value={493_800n} />
                </div>
              </CardBody>
            </Card>
            <Card>
              <CardBody className="space-y-3">
                <div className="flex items-center gap-3">
                  <Avatar name="Asha Patel" />
                  <div>
                    <p className="font-medium">Asha Patel</p>
                    <p className="text-ink-muted text-[12px]">Sales Agent</p>
                  </div>
                </div>
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
              </CardBody>
            </Card>
          </div>
        </Section>

        <Section title="Table (desktop lists)" id="table">
          <Table>
            <THead>
              <tr>
                <TH>Lead</TH>
                <TH>Budget</TH>
                <TH>Stage</TH>
                <TH>Next</TH>
              </tr>
            </THead>
            <TBody>
              <TR>
                <TD>Rohan Shah</TD>
                <TD>
                  <PriceText min={lakh(85)} max={cr(1.1)} size="sm" />
                </TD>
                <TD>
                  <StatusChip tone="sky">New</StatusChip>
                </TD>
                <TD className="text-ink-soft text-[13px]">Call · today 4:00 pm</TD>
              </TR>
              <TR>
                <TD>Meera Desai</TD>
                <TD>
                  <PriceText min={cr(1.85)} max={cr(2.4)} size="sm" />
                </TD>
                <TD>
                  <StatusChip tone="violet">Site visit</StatusChip>
                </TD>
                <TD className="text-ink-soft text-[13px]">Visit · 20 Dec 2026</TD>
              </TR>
              <TR>
                <TD>Kunal Joshi</TD>
                <TD>
                  <PriceText value={lakh(62)} size="sm" />
                </TD>
                <TD>
                  <StatusChip tone="rose">Overdue</StatusChip>
                </TD>
                <TD className="text-ink-soft text-[13px]">Follow-up · yesterday</TD>
              </TR>
            </TBody>
          </Table>
        </Section>

        <Section title="Interactive" id="inter">
          <Card>
            <CardBody>
              <InteractiveSamples />
            </CardBody>
          </Card>
        </Section>

        <Section title="Leads" id="leads">
          <Card>
            <CardBody>
              <LeadSamples />
            </CardBody>
          </Card>
        </Section>

        <Section title="Capture and routing" id="inbound">
          <Card>
            <CardBody>
              <InboundSamples />
            </CardBody>
          </Card>
        </Section>

        <Section title="Follow-ups and visits" id="followups">
          <Card>
            <CardBody>
              <FollowupSamples />
            </CardBody>
          </Card>
          <p className="text-ink-muted mt-4 mb-2 text-[12px]">
            Failed WhatsApp messages on Today (M14): the reason in plain words, and Retry for people
            who can work the lead (hidden here)
          </p>
          <FailedMessages
            canRetry={false}
            items={[
              {
                id: "00000000-0000-7000-8000-000000000001",
                leadId: "00000000-0000-7000-8000-000000000002",
                name: "Sample Buyer",
                templateName: "Thanks for your enquiry",
                failedAt: new Date("2026-12-18T05:30:00Z"),
                reason: "not_on_whatsapp",
              },
              {
                id: "00000000-0000-7000-8000-000000000003",
                leadId: "00000000-0000-7000-8000-000000000004",
                name: "Another Buyer",
                templateName: "Site visit confirmation",
                failedAt: new Date("2026-12-18T07:10:00Z"),
                reason: "window",
              },
            ]}
          />
        </Section>

        <Section title="Workflows" id="workflows">
          <p className="text-ink-muted mb-2 text-[12px]">
            Workflow runs (M16): waiting for the next step, finished, stopped (switched off, lead
            won or lost) and failed
          </p>
          <div className="flex flex-wrap gap-2">
            <RunStatusChip status="waiting" />
            <RunStatusChip status="done" />
            <RunStatusChip status="cancelled" />
            <RunStatusChip status="failed" />
          </div>
          <p className="text-ink-muted mt-3 mb-2 text-[12px]">
            Test runs (M17): a violet Test chip beside the status marks a run started with “Test on
            a lead”
          </p>
          <div className="flex flex-wrap gap-2">
            <RunStatusChip status="done" />
            <StatusChip tone="violet">Test</StatusChip>
          </div>
        </Section>

        <Section title="Shared live inventory" id="sharing">
          <p className="text-ink-muted mb-2 text-[12px]">
            Flat status as a partner firm sees it on a live link (M18): holder names and notes never
            leave the sharing firm
          </p>
          <div className="flex flex-wrap gap-2">
            <PartnerStatusChip status="available" />
            <PartnerStatusChip status="on_hold" />
            <PartnerStatusChip status="booked" />
            <PartnerStatusChip status="not_offered" />
          </div>
          <p className="text-ink-muted mt-3 mb-2 text-[12px]">
            Hold requests from partner firms: waiting, approved (the flat is held) and declined
          </p>
          <div className="flex flex-wrap gap-2">
            <HoldRequestChip status="pending" />
            <HoldRequestChip status="approved" />
            <HoldRequestChip status="declined" />
          </div>
        </Section>

        <Section title="Channel partners" id="channel-partners">
          <p className="text-ink-muted mb-2 text-[12px]">
            A buyer registered by a channel partner (M19): protected for the firm&apos;s window,
            booked (payout created), protection ended, released by the firm, or not going ahead
          </p>
          <div className="flex flex-wrap gap-2">
            <RegistrationChip state="protected" />
            <RegistrationChip state="booked" />
            <RegistrationChip state="expired" />
            <RegistrationChip state="released" />
            <RegistrationChip state="lost" />
          </div>
          <p className="text-ink-muted mt-3 mb-2 text-[12px]">
            Partner payouts: due, paid (date and UTR) and cancelled with the booking
          </p>
          <div className="flex flex-wrap gap-2">
            <PayoutStatusChip status="due" />
            <PayoutStatusChip status="paid" />
            <PayoutStatusChip status="cancelled" />
          </div>
        </Section>

        <Section title="Buyer page" id="buyer-page">
          <p className="text-ink-muted mb-2 text-[12px]">
            A buyer&apos;s payment lines on their private page (M20): paid, part paid, due and
            overdue. The page itself is at /b/&lt;link&gt;; staff make the link on a booking.
          </p>
          <div className="flex flex-wrap gap-2">
            <PaymentStateChip state="paid" />
            <PaymentStateChip state="part" />
            <PaymentStateChip state="due" />
            <PaymentStateChip state="overdue" />
          </div>
          <p className="text-ink-muted mt-3 mb-2 text-[12px]">
            Payment reminders on a booking (M21): on, paused for this booking, or off for the firm.
            Staff see the card on the booking; buyers and staff can download a payment statement
            PDF.
          </p>
          <div className="flex flex-wrap gap-2">
            <StatusChip tone="emerald">On</StatusChip>
            <StatusChip tone="amber">Paused</StatusChip>
            <StatusChip tone="neutral">Off</StatusChip>
          </div>
        </Section>

        <Section title="Inventory" id="inventory">
          <Card>
            <CardBody>
              <InventorySamples />
            </CardBody>
          </Card>
        </Section>

        <Section title="Matching" id="matching">
          <Card>
            <CardBody>
              <MatchingSamples />
            </CardBody>
          </Card>
        </Section>

        <Section title="Owners, rentals and leases" id="rentals">
          <Card>
            <CardBody>
              <RentalSamples />
            </CardBody>
          </Card>
        </Section>

        <Section title="Bookings and invoices" id="bookings">
          <Card>
            <CardBody>
              <BookingSamples />
            </CardBody>
          </Card>
          <p className="text-ink-muted mt-4 mb-2 text-[12px]">
            Brokerage collections (M22): ageing tiles for what payers owe, and the age chip on each
            open invoice (sky = not due, amber = up to 30 days late, rose = later).
          </p>
          <AgeingTiles
            totals={{
              notDue: 47_20_000_00n,
              d1_30: 4_72_000_00n,
              d31_60: 0n,
              d61_90: 1_18_000_00n,
              d90plus: 0n,
            }}
          />
          <div className="-mt-4 flex flex-wrap gap-2">
            <AgeChip bucket="notDue" days={0} />
            <AgeChip bucket="d1_30" days={12} />
            <AgeChip bucket="d61_90" days={74} />
            <StatusChip tone="amber">Follow up today</StatusChip>
          </div>
        </Section>

        <Section title="Team targets and incentives" id="team">
          <p className="text-ink-muted mb-2 text-[12px]">
            Progress bars (M23) always show their numbers as text too; the bar fills brand green and
            darkens at 100%. Incentive status: amber = waiting for approval, sky = approved, emerald
            = paid, neutral = cancelled.
          </p>
          <Card>
            <CardBody className="grid gap-4 sm:grid-cols-3">
              <Progress label="Site visits done" done={9} target={12} />
              <Progress label="Bookings" done={2} target={2} />
              <Progress label="Booking value" done={4} target={null} />
            </CardBody>
          </Card>
          <div className="mt-3 flex flex-wrap gap-2">
            <IncentiveStatusChip status="pending" />
            <IncentiveStatusChip status="approved" />
            <IncentiveStatusChip status="paid" />
            <IncentiveStatusChip status="cancelled" />
          </div>
        </Section>

        <Section title="Campaigns (M24)" id="campaigns">
          <p className="text-ink-muted mb-2 text-[12px]">
            Campaign status: neutral = draft, amber = scheduled, sky = sending, emerald = sent, rose
            = stopped. The channel is a quiet label; WhatsApp green stays on WhatsApp actions. The
            reach card counts people live as filters change and says why others are left out.
          </p>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <CampaignStatusChip status="draft" />
            <CampaignStatusChip status="scheduled" />
            <CampaignStatusChip status="sending" />
            <CampaignStatusChip status="sent" />
            <CampaignStatusChip status="cancelled" />
            <ChannelLabel channel="whatsapp" />
            <ChannelLabel channel="email" />
          </div>
          <div className="max-w-xs">
            <ReachCard
              channel="whatsapp"
              counting={false}
              preview={{
                people: 140,
                reachable: 96,
                noConsent: 38,
                noContact: 6,
                sample: ["Asha Rao", "Bina Shah"],
                tooMany: false,
              }}
            />
          </div>
        </Section>

        <Section title="Home loan files (M25)" id="loans">
          <p className="text-ink-muted mb-2 text-[12px]">
            Loan stage: amber = collecting documents, sky = applied, sanctioned or paying out,
            emerald = paid out, rose = rejected, neutral = withdrawn. On the booking, the steps show
            as pills (brand-900 for the current step, brand-100 with a tick for steps done) and the
            paid-out share as a brand-green bar with its percentage in text.
          </p>
          <div className="flex flex-wrap gap-2">
            <LoanStatusChip status="docs_pending" />
            <LoanStatusChip status="applied" />
            <LoanStatusChip status="sanctioned" />
            <LoanStatusChip status="disbursing" />
            <LoanStatusChip status="disbursed" />
            <LoanStatusChip status="rejected" />
            <LoanStatusChip status="withdrawn" />
          </div>
        </Section>

        <Section title="Analytics look across the app (M41)" id="analytics">
          <p className="text-ink-muted mb-2 text-[12px]">
            The Overview style reused on Today, Reports, Team and the lead page: a glass-dark
            headline band with the figure that matters and mint progress bars, KPI tiles with a
            12-month sparkline, initials and an inline value bar in team tables (value always in
            text beside the bar), and the lead pulse card (age, touches, last touch in rose once a
            week passes, touches per week with hover and arrow-key readouts).
          </p>
          <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
            <HeroBand
              eyebrow="Team booking value · December 2026"
              value="₹4.76 Cr"
              sub="79% of the ₹6 Cr team target"
              aside={
                <div className="grid gap-3 rounded-2xl border border-white/10 bg-white/5 p-4">
                  <TargetBar
                    onDark
                    label="Site visits done"
                    done={4}
                    target={28}
                    doneDisplay="4"
                    targetDisplay="28"
                  />
                  <TargetBar
                    onDark
                    label="Bookings"
                    done={3}
                    target={4}
                    doneDisplay="3"
                    targetDisplay="4"
                  />
                </div>
              }
            />
            <LeadPulseCard
              p={{
                ageDays: 3,
                touches: 6,
                lastTouchDays: 1,
                calls: 1,
                whatsapp: 2,
                visits: 1,
                notes: 1,
                weekly: [0, 0, 0, 0, 0, 1, 2, 3],
              }}
            />
          </div>
          <Card className="mt-4 space-y-3 p-4">
            {[
              ["Nidhi Mehta", 666000, "₹6.66 L"],
              ["Arjun Desai", 476000, "₹4.76 L"],
            ].map(([name, v, d]) => (
              <div key={String(name)} className="flex items-center gap-3 text-[14px]">
                <Initials name={String(name)} />
                <span className="text-ink w-32 font-medium">{name}</span>
                <ValueBar className="flex-1" value={Number(v)} max={666000} display={String(d)} />
              </div>
            ))}
          </Card>
        </Section>

        <Section title="Possession and handover (M42)" id="possession">
          <p className="text-ink-muted mb-2 text-[12px]">
            The booking page&apos;s possession panel: status chip (sky upcoming, amber snags open,
            emerald ready and handed over), days left, the four dates as glass-inset tiles, the
            handover checklist with a progress bar, and the snag list (amber open, sky fixed,
            emerald accepted). Staff see edit, hand over, fix and reopen; this sample is read-only.
            The buyer&apos;s page shows the same card without staff names or notes, with a form to
            report a snag.
          </p>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <PossessionStatusChip status="upcoming" />
            <PossessionStatusChip status="snagging" />
            <PossessionStatusChip status="ready" />
            <PossessionStatusChip status="handed_over" />
            <DaysLeft days={12} />
            <DaysLeft days={-3} />
          </div>
          <PossessionPanel
            today="2026-12-23"
            d={{
              bookingId: "00000000-0000-7000-8000-000000000042",
              possessionOn: "2027-01-15",
              daysLeft: 23,
              status: "snagging",
              offerOn: "2026-12-01",
              inspectionOn: "2026-12-20",
              checklist: {
                possession_letter: "2026-12-01",
                occupancy_certificate: "2026-12-05",
                maintenance_paid: "2026-12-18",
              },
              progress: { done: 3, total: 7 },
              handedOverOn: null,
              handedOverByName: null,
              keysCount: null,
              notes: null,
              reminded30On: "2026-12-16",
              reminded7On: null,
              openSnags: 1,
              snags: [
                {
                  id: "00000000-0000-7000-8000-000000000a01",
                  room: "bathroom",
                  description: "Shower drain is slow",
                  status: "open",
                  source: "buyer",
                  reportedByName: null,
                  fixedOn: null,
                  acceptedOn: null,
                  createdAt: new Date("2026-12-20T10:00:00Z"),
                },
                {
                  id: "00000000-0000-7000-8000-000000000a02",
                  room: "doors_windows",
                  description: "Balcony door does not lock",
                  status: "fixed",
                  source: "staff",
                  reportedByName: "Rohan Desai",
                  fixedOn: "2026-12-22",
                  acceptedOn: null,
                  createdAt: new Date("2026-12-20T10:00:00Z"),
                },
              ],
              can: { manage: false },
            }}
          />
        </Section>

        <Section title="Pre-launch EOIs (M43)" id="eoi">
          <p className="text-ink-muted mb-2 text-[12px]">
            EOI status chips (amber waiting, emerald booked, neutral refunded) and the lead
            page&apos;s EOI card: queue number and project, token and date, and a link to the
            acknowledgement PDF. The project&apos;s EOIs tab adds the EOI window, four number tiles,
            the queue table (cards on phones) and the allot dialog, which ranks free flats by how
            many of the buyer&apos;s four wishes they meet.
          </p>
          <div className="mb-3 flex flex-wrap gap-2">
            <EoiStatusChip status="active" />
            <EoiStatusChip status="converted" />
            <EoiStatusChip status="refunded" />
          </div>
          <div className="max-w-sm">
            <LeadEoisCard
              leadId="00000000-0000-7000-8000-000000000043"
              today="2026-12-23"
              d={{
                can: { record: false, allot: false },
                projects: [],
                rows: [
                  {
                    id: "00000000-0000-7000-8000-000000000e01",
                    queueNo: 1,
                    label: "#001",
                    projectId: "00000000-0000-7000-8000-000000000e02",
                    projectName: "Riverfront Residency",
                    leadId: "00000000-0000-7000-8000-000000000043",
                    buyerName: "Aakash Thakkar",
                    ownerName: "Pooja Trivedi",
                    tokenPaise: 2_00_000_00n,
                    paidOn: "2026-12-12",
                    mode: "cheque",
                    reference: null,
                    bhk: [4],
                    towerId: null,
                    towerName: "Tower A",
                    floorBand: "high",
                    budgetMaxPaise: 2_60_00_000_00n,
                    notes: null,
                    status: "active",
                    bookingId: null,
                    unitNumber: null,
                    convertedOn: null,
                    refundedOn: null,
                    refundPaise: null,
                  },
                ],
              }}
            />
          </div>
        </Section>

        <Section title="Sideways tab rows on phones (QA pass)" id="tab-rows">
          <p className="text-ink-muted text-[12px]">
            Long tab rows (Settings, Inventory, project and lead tabs) scroll sideways on phones.
            ActiveTabScroller, mounted once in the app layout, moves each row so the open tab
            (aria-current or aria-selected) shows after every navigation. It moves only the row,
            once per visit, without animation. Tab labels never wrap, and scrolling tables keep
            their hidden screen-reader text inside the scroll box, so pages never grow wider than
            the phone. Small controls and record links carry the tap-area utility: an invisible
            touch zone of at least 40 by 40px centred on them, so they are easy to tap without
            looking bigger (switches, the follow-up tick, name links in lists, filter pills).
          </p>
        </Section>

        <Section title="Smaller first download" id="bundle">
          <p className="text-ink-muted text-[12px]">
            Screens that run in the browser take the shared action helper (useRun) from its own
            small file, and the activity wording (useActivityLabel) from another, instead of from
            the large lead panels file. Lists and rules they need (possession rooms, password
            length, quote and report choices, loan steps, campaign and paper options) come from
            zod-free *-options files; the schema files re-export them for the server. A unit test
            fails if any browser screen reaches zod again. The sign-out helper loads only when
            someone signs out. Each page now downloads about 50 KB less after compression.
          </p>
        </Section>

        <Section title="Fewer database trips" id="db-trips">
          <p className="text-ink-muted text-[12px]">
            No visual change. Pages read their numbers in fewer steps: oneTrip asks several counts
            in one database request, and withTenantRead loads independent parts of a page side by
            side on a small read-only pool of its own, still inside the firm&apos;s walls. Overview,
            Today, Leads and a lead open about 20&ndash;40 ms sooner.
          </p>
        </Section>

        <Section title="Firm expenses and profit (M47)" id="finance">
          <p className="text-ink-muted mb-2 text-[12px]">
            The profit page pairs two bars a month on one axis: income solid brand-600, costs
            outlined brand-800 on brand-100, so they differ by shape as well as shade, with a legend
            and a month table under &ldquo;Show the figures&rdquo;. Expenses are a plain table on
            desktop and cards on phones (no blur), with a &ldquo;Regular&rdquo; marker and bill
            pills (40px tap targets, with a remove button).
          </p>
          <FinanceSample />
        </Section>

        <Section title="Resale offers and deals (M46)" id="resale">
          <p className="text-ink-muted mb-2 text-[12px]">
            Offer chips (sky open, amber countered, emerald accepted, rose declined, neutral
            withdrawn) on the buyer&apos;s lead and the flat&apos;s page; deal chips (amber token,
            violet agreement, emerald registered, rose cancelled). The deal page has a three-step
            stepper (brand-50 once reached), a title-papers checklist with 40px rows and brokerage
            cards for the seller&apos;s and buyer&apos;s side, each with its own invoice button.
          </p>
          <ResaleSample />
        </Section>

        <Section title="Construction progress (M45)" id="construction">
          <p className="text-ink-muted mb-2 text-[12px]">
            Project &rarr; Construction: a brand progress bar, the stages in order with chips
            (emerald done, sky planned, rose running late) and how many installments wait on each;
            &ldquo;Mark done&rdquo; makes them due and offers a demand letter on the booking. Site
            updates are glass cards with up to six photos (inner media 16px, scale 1.04 on hover)
            and an emerald &ldquo;Buyers see this&rdquo; or neutral &ldquo;Staff only&rdquo; chip.
            The buyer&apos;s page shows the same bar, stage pills and the shared updates.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              <StageProgress done={4} total={9} />
              <div className="flex flex-wrap gap-2">
                <StageChip state="done" />
                <StageChip state="planned" />
                <StageChip state="late" />
              </div>
            </div>
            <ul>
              <UpdateCard
                u={{
                  id: "00000000-0000-7000-8000-000000000045",
                  title: "Slab 5 cast in Tower A",
                  body: "Shuttering comes off next week; plaster has started on floors 1–3.",
                  postedOn: "2026-12-18",
                  towerName: "Tower A",
                  stageName: "Slab 5",
                  photos: [],
                  sharedWithBuyers: true,
                }}
              />
            </ul>
          </div>
        </Section>

        <Section title="Telecaller calling queue (M44)" id="calls">
          <p className="text-ink-muted mb-2 text-[12px]">
            Why a buyer is in the queue, as chips with an icon (amber call-back due, sky new lead,
            orange try again, violet gone quiet). The /calls page shows one buyer at a time with the
            call buttons, eight outcome buttons, call-back presets and &quot;Save and next&quot;;
            the right rail has today&apos;s numbers, what is waiting and who is up next. Managers
            get a &quot;Team today&quot; table and the queue rules.
          </p>
          <div className="flex flex-wrap gap-2">
            <BucketChip bucket="callback" />
            <BucketChip bucket="new" />
            <BucketChip bucket="retry" />
            <BucketChip bucket="quiet" />
          </div>
        </Section>

        <Section title="Owner dashboard (M40)" id="overview">
          <p className="text-ink-muted mb-2 text-[12px]">
            Overview (owner and admins): &ldquo;Needs attention&rdquo; first, each line a link to
            the list where you act; month-to-date tiles with the change against the same days last
            month in words (brand green up, rose down) and progress to target; pipeline by stage in
            one-hue bars; money in and out as glass-inset rows; the team table with rose and amber
            chips for waiting leads and overdue follow-ups. No blur on the table.
          </p>
          <OverviewSample />
        </Section>

        <Section title="Lead source quality (M39)" id="source-quality">
          <p className="text-ink-muted mb-2 text-[12px]">
            Reports &rarr; Lead sources: KPI tiles, &ldquo;What stands out&rdquo; lines (brand
            sparkle for good news, amber icon for a warning, always with words), one-hue bars for
            booking % and first-call time, a plain table on desktop (no blur) and a card per source
            on phones. Ad spend columns only for firm-wide viewers.
          </p>
          <SourceQualitySample />
        </Section>

        <Section title="Referral rewards (M38)" id="referrals">
          <p className="text-ink-muted mb-2 text-[12px]">
            Lead page right rail: the buyer&rsquo;s 6-letter code in large brand-900 mono, the
            private link with Copy and a WhatsApp-green Share (WhatsApp only), and who referred this
            lead. Leads &rarr; Referrals: top referrers table (no blur), recent friends, and for
            Accounts the rewards list with amber &ldquo;To pay&rdquo;, emerald &ldquo;Paid&rdquo;
            and rose &ldquo;Cancelled&rdquo; chips.
          </p>
          <ReferralsSample />
        </Section>

        <Section title="Price news (M37)" id="price-news">
          <p className="text-ink-muted mb-2 text-[12px]">
            Inventory &rarr; Price news: one glass card per project with news in the last 30 days.
            Chips by meaning: emerald for prices down (good for buyers), amber for prices up, sky
            for new homes; an amber &ldquo;not told yet&rdquo; chip turns emerald once buyers were
            told. &ldquo;Tell buyers&rdquo; opens the project page: news pills, the message line, a
            marketing template, and a checklist of buyers who fit (masked contact details never
            reach the page).
          </p>
          <PriceNewsSample />
        </Section>

        <Section title="Win-back (M36)" id="winback">
          <p className="text-ink-muted mb-2 text-[12px]">
            Leads &rarr; Worth another try: one glass card per lost lead with the rose lost-reason
            chip, the old requirement, an inset panel of units that fit now (brand-50
            &ldquo;New&rdquo; pill for units added since the loss, prices in brand-900), then
            Reopen, WhatsApp check-in (WhatsApp green), Snooze and No more tries. Lost stages now
            ask for a reason from a short list.
          </p>
          <WinbackSample />
        </Section>

        <Section title="Duplicate cleanup (M35)" id="duplicates">
          <p className="text-ink-muted mb-2 text-[12px]">
            Leads &rarr; Possible duplicates: one glass card per pair with a reason chip (rose same
            person, amber same phone or email, sky same name), the two leads side by side as inset
            panels (masked phone and email, stage, owner, dates, history counts) with a radio to
            pick the one to keep (brand ring; &ldquo;More history&rdquo; marks the suggestion), then
            Merge or &ldquo;Not the same person&rdquo;.
          </p>
          <DuplicatesSample />
        </Section>

        <Section title="Lead handover (M34)" id="handover">
          <p className="text-ink-muted mb-2 text-[12px]">
            Team &rarr; Handover: pick a person, see their open leads, follow-ups and upcoming
            visits as three inset tiles, choose why (radio cards with the brand ring) and who takes
            them (one person, 40px pill toggles for an even split, or one select per project).
            Recent handovers list with status chips (sky covering, emerald back, neutral moved) and
            &ldquo;Bring back now&rdquo; for running leave cover.
          </p>
          <HandoverSample />
        </Section>

        <Section title="Calendar sync (M33)" id="calendar">
          <p className="text-ink-muted mb-2 text-[12px]">
            &ldquo;Add to my calendar&rdquo; on Visits opens this panel: three 40px inset buttons
            that open Google Calendar, Outlook or the phone&rsquo;s calendar with the private link
            filled in, the link to copy, a switch for follow-ups, two radio cards for how much the
            events say (the chosen one gets the brand ring), and New link / Stop syncing as ghost
            buttons (New link asks once, in rose). Settings has the firm&rsquo;s switch.
          </p>
          <CalendarSample />
        </Section>

        <Section title="Morning digest (M32)" id="digest">
          <p className="text-ink-muted mb-2 text-[12px]">
            The Today card: &ldquo;Needs attention&rdquo; pills (40px, soft status tones: sky for
            new leads, orange for hot leads gone quiet, amber for payments due, rose for overdue)
            that open the matching list; for managers, six inset tiles with the team&rsquo;s numbers
            (22px counts); and the member&rsquo;s email switch. &ldquo;See the email&rdquo; shows
            the plain-text email, which holds counts and a link, never buyer names or numbers.
            Settings has the firm&rsquo;s switch.
          </p>
          <DigestSample />
        </Section>

        <Section title="Site visit day (M31)" id="visit-day">
          <p className="text-ink-muted mb-2 text-[12px]">
            Today&rsquo;s live board (glass card, inset tiles with a coloured dot, 22px counts):
            planned, on the way (amber), at site (emerald), done, no-show (rose) and the average
            buyer rating. Visit rows add an amber &ldquo;On the way&rdquo; or emerald &ldquo;At
            site&rdquo; chip, the check-in distance (green within 500 m, amber further), the
            buyer&rsquo;s likes (+) and concerns (−), the next step and the buyer&rsquo;s own star
            rating. Agents see On my way, Check in and Finish visit buttons (40px). The
            buyer&rsquo;s rating page at /v/… has five 44px stars.
          </p>
          <VisitDaySamples />
        </Section>

        <Section title="Portal listing feed (M30)" id="portals">
          <p className="text-ink-muted mb-2 text-[12px]">
            Listing chips: sky = draft, emerald = on portals, amber = published but held back (the
            home is not available or has no photos), neutral = paused. On a resale or rental home
            the Portal listing card holds the headline, description, price switch and a photo grid
            (16px inner radius, cover first). Inventory → Portals lists listings on a solid surface
            (no blur) and, for admins, the feeds with their copyable links.
          </p>
          <ListingChipsDemo />
        </Section>

        <Section title="WhatsApp inbox (M29)" id="inbox">
          <p className="text-ink-muted mb-2 text-[12px]">
            Chats list on a solid surface (no blur, it can be long): name, last message, time, and
            an unread count in WhatsApp green. Buyer messages sit left on white; the firm&rsquo;s
            replies sit right on brand-50 with ticks (grey = sent or delivered, green = read). The
            Send button is WhatsApp green because it sends on WhatsApp.
          </p>
          <div className="max-w-md">
            <InboxBubblesDemo />
          </div>
        </Section>

        <Section title="Booking papers (M28)" id="papers">
          <p className="text-ink-muted mb-2 text-[12px]">
            Paper status chips: sky = draft, amber = waiting for the buyer, emerald = accepted, rose
            = changes asked, neutral = withdrawn. On the booking, a card lists each paper with PDF,
            Send and Withdraw. On the buyer page the card gets a brand-200 ring while a paper waits;
            accepting opens a glass-inset panel with the code field and the agree box.
          </p>
          <div className="flex flex-wrap gap-2">
            <PaperStatusChip status="draft" />
            <PaperStatusChip status="sent" />
            <PaperStatusChip status="accepted" />
            <PaperStatusChip status="declined" />
            <PaperStatusChip status="withdrawn" />
          </div>
        </Section>

        <Section title="Cost sheets and quotes (M26)" id="quotes">
          <p className="text-ink-muted mb-2 text-[12px]">
            Quote status: sky = open, emerald = booked, amber = expired, neutral = withdrawn. The
            cost sheet sits on glass-inset: one line per charge (discounts in emerald with a minus),
            the agreement value in brand-900 semibold, and the all-in total at 22px in the price
            colour. The same lines print on the PDF.
          </p>
          <div className="mb-3 flex flex-wrap gap-2">
            <QuoteStatusChip status="open" expired={false} />
            <QuoteStatusChip status="booked" expired={false} />
            <QuoteStatusChip status="open" expired />
            <QuoteStatusChip status="withdrawn" expired={false} />
          </div>
          <CostSheet
            className="max-w-md"
            b={buildQuote(
              { source: "price", pricePaise: 85_00_000_00n },
              {
                discountPaise: 1_00_000_00n,
                gstBps: 500,
                stampDutyBps: 490,
                registrationBps: 0,
                extras: [{ label: "Maintenance deposit", amountPaise: 50_000_00n }],
              },
            )}
          />
        </Section>

        <Section title="Lead scores (M27)" id="scores">
          <p className="text-ink-muted mb-2 text-[12px]">
            Score chip: orange = hot (70+), amber = warm (40–69), neutral = cold. The band is always
            written next to the number. On the lead, a 0–100 bar (orange, amber or grey fill with
            white ticks at 40 and 70) and the reasons, each with its points in emerald (+) or rose
            (−). Today lists the call-first and went-cold lists as glass-inset rows.
          </p>
          <div className="flex flex-wrap gap-2">
            <ScoreChip score={86} band="hot" />
            <ScoreChip score={55} band="warm" />
            <ScoreChip score={22} band="cold" />
          </div>
        </Section>

        <Section title="Reports and custom fields" id="reports">
          <ReportSamples />
        </Section>

        <Section title="Privacy requests" id="privacy">
          <PrivacySamples />
        </Section>

        <Section title="Plan and billing" id="billing">
          <BillingSamples />
        </Section>

        <Section title="Empty state and page header" id="empty">
          <Card>
            <CardBody>
              <PageHeader
                eyebrow="Inventory"
                title="Projects"
                description="Projects your firm sells, across developers."
                actions={
                  <Button>
                    <Plus aria-hidden /> Add project
                  </Button>
                }
              />
            </CardBody>
          </Card>
          <EmptyState
            icon={Building2}
            title="No projects yet"
            body="Add your first project to start matching buyers."
            action={<Button>Add project</Button>}
          />
        </Section>
      </main>
    </div>
  );
}
