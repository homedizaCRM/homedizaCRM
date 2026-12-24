"use client";
import { MessageCircleWarning, RotateCw } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/misc";
import { retryMessageAction } from "@/server/actions/followups";
import type { MyDay } from "@/server/queries/followups";
import { formatDateTime } from "@/lib/format";
import type { MessageFailReason } from "@/lib/followup-options";

/**
 * M14: WhatsApp messages that did not reach the buyer in the last 7 days, with the reason in plain
 * words and a Retry button. Lists only leads the user can see (own, or the team's for managers).
 */
export function FailedMessages({ items, canRetry }: { items: MyDay["failed"]; canRetry: boolean }) {
  const t = useTranslations("today.failed");
  if (!items.length) return null;
  return (
    <Card className="border-rose-200 p-5" data-testid="failed-messages">
      <h2 className="mb-1 flex items-center gap-2 text-[17px] font-semibold text-rose-800">
        <MessageCircleWarning className="size-5" aria-hidden /> {t("title", { n: items.length })}
      </h2>
      <p className="text-ink-muted mb-3 text-[13px]">{t("description")}</p>
      <ul className="divide-line divide-y">
        {items.map((m) => (
          <FailedRow key={m.id} m={m} canRetry={canRetry} />
        ))}
      </ul>
    </Card>
  );
}

function FailedRow({ m, canRetry }: { m: MyDay["failed"][number]; canRetry: boolean }) {
  const t = useTranslations("today.failed");
  const { run, pending, error } = useRun();
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3" data-testid="failed-row">
      <div className="min-w-0">
        <Link
          href={`/leads/${m.leadId}`}
          className="tap-area text-ink hover:text-brand-700 focus-visible:ring-brand-600 rounded text-[15px] font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
        >
          {m.name}
        </Link>
        <p className="text-ink-soft text-[13px]">
          <FailReasonText reason={m.reason} />
        </p>
        <p className="text-ink-muted text-[12px]">
          {m.templateName}
          {m.failedAt ? ` · ${formatDateTime(m.failedAt)}` : null}
        </p>
        {error ? (
          <Alert tone="error" className="mt-2">
            {error}
          </Alert>
        ) : null}
      </div>
      {canRetry ? (
        <Button
          variant="secondary"
          size="sm"
          loading={pending}
          aria-label={t("retryLabel", { name: m.name })}
          onClick={() => run(() => retryMessageAction({ messageId: m.id }))}
        >
          <RotateCw aria-hidden /> {t("retry")}
        </Button>
      ) : null}
    </li>
  );
}

export function FailReasonText({ reason }: { reason: MessageFailReason }) {
  const t = useTranslations("followups.whatsapp.failReasons");
  return <>{t(reason)}</>;
}
