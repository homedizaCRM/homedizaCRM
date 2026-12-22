"use client";
import { Ban, Copy, Download, Handshake, Mail, MessageCircle } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useRun } from "@/components/leads/lead-panels";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { sendQuoteAction, withdrawQuoteAction } from "@/server/actions/quotes";
import type { QuoteDetailData } from "@/server/queries/quotes";

/** What staff can do with a quote: copy or send its link, the PDF, book the flat, withdraw. */
export function QuoteActions({ d }: { d: QuoteDetailData }) {
  const t = useTranslations("quotes");
  const { run, pending, error } = useRun();
  const [done, setDone] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [templateId, setTemplateId] = useState(d.templates[0]?.id ?? "");
  const q = d.quote;
  const live = q.status === "open" && !q.expired;
  const chosen = d.templates.find((x) => x.id === templateId);

  return (
    <section
      className="glass-shine space-y-3 rounded-[var(--radius-card)] p-5"
      aria-label={t("detail.actions")}
    >
      <a
        href={`/api/quotes/${q.id}/pdf`}
        target="_blank"
        rel="noopener"
        className={buttonVariants({ variant: "secondary", className: "w-full" })}
      >
        <Download className="size-4" aria-hidden /> {t("detail.pdf")}
      </a>
      {d.url && live ? (
        <Button
          variant="secondary"
          className="w-full"
          onClick={async () => {
            await navigator.clipboard?.writeText(d.url!).catch(() => undefined);
            setCopied(true);
          }}
        >
          <Copy className="size-4" aria-hidden /> {copied ? t("detail.copied") : t("detail.copy")}
        </Button>
      ) : null}
      {d.can.manage && live ? (
        <>
          {d.templates.length ? (
            <div className="glass-inset space-y-2 rounded-2xl p-3">
              <Field label={t("detail.template")} htmlFor="q-template">
                <Select
                  id="q-template"
                  value={templateId}
                  onChange={(e) => setTemplateId(e.target.value)}
                >
                  {d.templates.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.hasLink ? x.label : t("detail.noLinkField", { label: x.label })}
                    </option>
                  ))}
                </Select>
              </Field>
              {chosen && !chosen.hasLink ? (
                <p className="text-ink-muted text-[12px]">{t("detail.noLinkHint")}</p>
              ) : null}
              <Button
                variant="whatsapp"
                className="w-full"
                disabled={pending || !templateId}
                onClick={() =>
                  run(
                    () => sendQuoteAction({ via: "whatsapp", quoteId: q.id, templateId }),
                    () => setDone(t("detail.sentWhatsapp")),
                  )
                }
              >
                <MessageCircle className="size-4" aria-hidden /> {t("detail.sendWhatsapp")}
              </Button>
            </div>
          ) : (
            <p className="text-ink-muted text-[12px]">{t("detail.noTemplates")}</p>
          )}
          {d.buyerHasEmail ? (
            <Button
              variant="secondary"
              className="w-full"
              disabled={pending}
              onClick={() =>
                run(
                  () => sendQuoteAction({ via: "email", quoteId: q.id }),
                  () => setDone(t("detail.sentEmail")),
                )
              }
            >
              <Mail className="size-4" aria-hidden /> {t("detail.sendEmail")}
            </Button>
          ) : null}
        </>
      ) : null}
      {q.status === "open" && d.can.book && q.unitId && q.unit.available ? (
        <Link
          href={`/bookings?lead=${q.leadId}&unit=${q.unitId}`}
          className={buttonVariants({ variant: "primary", className: "w-full" })}
        >
          <Handshake className="size-4" aria-hidden /> {t("detail.book")}
        </Link>
      ) : null}
      {q.bookingId ? (
        <Link
          href={`/bookings/${q.bookingId}`}
          className={buttonVariants({ variant: "secondary", className: "w-full" })}
        >
          <Handshake className="size-4" aria-hidden /> {t("detail.openBooking")}
        </Link>
      ) : null}
      {d.can.manage && q.status === "open" ? (
        <Button
          variant="ghost"
          className="w-full text-rose-700"
          disabled={pending}
          onClick={() =>
            confirm(t("detail.withdrawConfirm")) &&
            run(() => withdrawQuoteAction({ quoteId: q.id }))
          }
        >
          <Ban className="size-4" aria-hidden /> {t("detail.withdraw")}
        </Button>
      ) : null}
      {q.expired ? <Alert tone="info">{t("detail.expired")}</Alert> : null}
      {done ? <Alert tone="success">{done}</Alert> : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
    </section>
  );
}
