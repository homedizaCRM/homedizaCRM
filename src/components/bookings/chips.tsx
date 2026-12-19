import { useTranslations } from "next-intl";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";

export const BOOKING_STAGES = [
  "tentative",
  "booked",
  "agreement",
  "loan",
  "registered",
  "possession",
] as const;
export type BookingStage = (typeof BOOKING_STAGES)[number] | "cancelled";
export const LOAN_STATUSES = ["applied", "sanctioned", "disbursed"] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];
export const PAYMENT_MODES = ["neft", "rtgs", "upi", "cheque", "cash", "loan", "other"] as const;

const STAGE_TONE: Record<BookingStage, ChipTone> = {
  tentative: "amber",
  booked: "violet",
  agreement: "sky",
  loan: "amber",
  registered: "emerald",
  possession: "emerald",
  cancelled: "rose",
};

export function BookingStageChip({ stage }: { stage: BookingStage }) {
  const t = useTranslations("bookings.stage");
  return <StatusChip tone={STAGE_TONE[stage]}>{t(stage)}</StatusChip>;
}

export type InvoiceStatus = "draft" | "issued" | "part_paid" | "paid" | "cancelled";
const INVOICE_TONE: Record<InvoiceStatus, ChipTone> = {
  draft: "neutral",
  issued: "sky",
  part_paid: "amber",
  paid: "emerald",
  cancelled: "rose",
};

export function InvoiceStatusChip({
  status,
  overdue = false,
}: {
  status: InvoiceStatus;
  overdue?: boolean;
}) {
  const t = useTranslations("bookings.invoiceStatus");
  if (overdue) return <StatusChip tone="rose">{t("overdue")}</StatusChip>;
  return <StatusChip tone={INVOICE_TONE[status]}>{t(status)}</StatusChip>;
}
