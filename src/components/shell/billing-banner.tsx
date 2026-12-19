import { AlertTriangle, Clock } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { BillingState } from "@/lib/billing";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";

/**
 * One line above every page when the plan needs attention. Read-only is shown to everyone (it
 * explains why saving fails); trial and grace reminders only to people who can pay.
 */
export async function BillingBanner({
  state,
  canManage,
}: {
  state: BillingState;
  canManage: boolean;
}) {
  const show =
    state.phase === "read_only" || (canManage && state.remind && state.phase !== "comped");
  if (!show) return null;
  const t = await getTranslations("billing.banner");
  const text =
    state.phase === "trial"
      ? t("trial", { n: state.daysLeft ?? 0 })
      : state.phase === "grace"
        ? t("grace", { date: state.endsAt ? formatDate(state.endsAt) : "" })
        : t("read_only");
  const urgent = state.phase === "read_only" || state.phase === "grace";
  const Icon = urgent ? AlertTriangle : Clock;
  return (
    <div
      role={urgent ? "alert" : "status"}
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-[13px] sm:px-6 lg:px-8",
        urgent
          ? "border-rose-200 bg-rose-50 text-rose-900"
          : "border-amber-200 bg-amber-50 text-amber-900",
      )}
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className="flex-1">{text}</span>
      {canManage ? (
        <Link
          href="/settings/billing"
          className="focus-visible:ring-brand-600 inline-flex min-h-10 items-center rounded-xl px-2 font-semibold underline underline-offset-2 focus-visible:ring-2 focus-visible:outline-none"
        >
          {t("action")}
        </Link>
      ) : (
        <span className="font-medium">{t("ask")}</span>
      )}
    </div>
  );
}
