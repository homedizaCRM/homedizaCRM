"use client";
import { Bell } from "lucide-react";
import Link from "next/link";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { Popover } from "radix-ui";
import { markNotificationsRead } from "@/server/actions/inbound";
import { cn } from "@/lib/cn";
import type { MessageFailReason } from "@/lib/followup-options";
import type { NotificationKind } from "@/lib/lead-options";

type Item = {
  id: string;
  kind: NotificationKind;
  leadId: string | null;
  leadName: string | null;
  href: string;
  detail: string | null;
  reason: MessageFailReason | null;
  read: boolean;
  createdAt: string;
};

const DOT: Record<NotificationKind, string> = {
  lead_assigned: "bg-sky-500",
  sla_breach: "bg-rose-500",
  re_enquiry: "bg-violet-500",
  task_assigned: "bg-amber-500",
  visit_assigned: "bg-violet-500",
  payment_due: "bg-amber-500",
  invoice_overdue: "bg-rose-500",
  billing: "bg-amber-500",
  booking_tentative: "bg-amber-500",
  visit_feedback: "bg-violet-500",
  lease_renewal: "bg-amber-500",
  lease_ended: "bg-rose-500",
  mandate_ending: "bg-amber-500",
  mandate_ended: "bg-rose-500",
  workflow: "bg-brand-500",
  rent_due: "bg-amber-500",
  message_failed: "bg-rose-500",
  hold_request: "bg-amber-500",
  partner_payout: "bg-emerald-500",
  collection_followup: "bg-amber-500",
  loan_followup: "bg-amber-500",
  lead_cooled: "bg-orange-500",
  paper_answered: "bg-emerald-500",
  wa_message: "bg-[#1FAF38]",
  visit_rated: "bg-violet-500",
  handover: "bg-sky-500",
  winback: "bg-sky-500",
  possession_due: "bg-emerald-500",
  snag_reported: "bg-amber-500",
};

/** Polls /api/notifications every minute and when opened. */
export function NotificationBell() {
  const t = useTranslations("notifications");
  const tr = useTranslations("followups.whatsapp.failReasons");
  const f = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const [data, setData] = useState<{ unread: number; items: Item[] }>({ unread: 0, items: [] });
  const [open, setOpen] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch("/api/notifications", { cache: "no-store" });
      if (r.ok) setData((await r.json()) as { unread: number; items: Item[] });
    } catch {
      // Offline or signed out: keep what we have.
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void refresh(), 0);
    const id = setInterval(() => void refresh(), 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [refresh]);

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) void refresh();
      }}
    >
      <Popover.Trigger
        className="focus-visible:ring-mint relative grid size-10 place-items-center rounded-xl hover:bg-white/10 focus-visible:ring-2 focus-visible:outline-none"
        aria-label={`${t("open")}${data.unread ? ` (${t("unread", { n: data.unread })})` : ""}`}
      >
        <Bell className="size-5" aria-hidden />
        {data.unread ? (
          <span className="bg-mint text-brand-950 absolute top-1 right-1 grid min-w-4 place-items-center rounded-full px-1 text-[10px] font-bold">
            {data.unread > 9 ? "9+" : data.unread}
          </span>
        ) : null}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          className="glass-shine text-ink z-50 w-[min(22rem,calc(100vw-1.5rem))] rounded-[var(--radius-card)] p-2"
        >
          <div className="flex items-center justify-between px-2 py-1.5">
            <p className="text-brand-900 text-[15px] font-semibold">{t("title")}</p>
            {data.unread ? (
              <button
                type="button"
                className="text-brand-700 hover:bg-brand-50 rounded-lg px-2 py-1 text-[12px] font-medium"
                onClick={async () => {
                  await markNotificationsRead({});
                  await refresh();
                }}
              >
                {t("markAll")}
              </button>
            ) : null}
          </div>
          {data.items.length === 0 ? (
            <p className="text-ink-muted px-2 py-6 text-center text-[13px]">{t("empty")}</p>
          ) : (
            <ul className="max-h-96 overflow-y-auto">
              {data.items.map((n) => (
                <li key={n.id}>
                  <Link
                    href={n.href}
                    onClick={() => {
                      setOpen(false);
                      if (!n.read) void markNotificationsRead({ ids: [n.id] }).then(refresh);
                    }}
                    className={cn(
                      "hover:bg-brand-50 flex gap-3 rounded-xl px-2 py-2.5",
                      !n.read && "bg-white/60",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-1.5 size-2 shrink-0 rounded-full",
                        n.read ? "bg-line" : DOT[n.kind],
                      )}
                      aria-hidden
                    />
                    <span className="min-w-0">
                      <span className="text-ink block text-[13px] font-medium">
                        {t(`kinds.${n.kind}`)}
                      </span>
                      {n.leadName || n.detail ? (
                        <span className="text-ink-soft block truncate text-[13px]">
                          {[n.leadName, n.detail].filter(Boolean).join(" · ")}
                        </span>
                      ) : null}
                      {n.reason ? (
                        <span className="block text-[12px] text-rose-700">{tr(n.reason)}</span>
                      ) : null}
                      <span className="text-ink-muted block text-[11px]">
                        {f.relativeTime(new Date(n.createdAt), now)}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
