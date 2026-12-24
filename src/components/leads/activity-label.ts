"use client";
import { useTranslations } from "next-intl";
import {
  CALL_OUTCOMES,
  VISIT_STATUSES,
  type CallOutcome,
  type VisitStatus,
} from "@/lib/followup-options";
import { formatDate, formatDateTime, formatINR } from "@/lib/format";
import { SNAG_ROOMS, type SnagRoom } from "@/lib/possession-options";

/** Plain-language line for one history entry (the lead page and the list's quick panel share it). */
export function useActivityLabel() {
  const ta = useTranslations("leads.activity");
  const tRoom = useTranslations("possession.rooms");
  const tr = useTranslations("leads.routedBy");
  const tv = useTranslations("visits");
  const tc = useTranslations("followups.call");
  return (kind: string, data: Record<string, unknown>) => {
    const str = (k: string) => (typeof data[k] === "string" ? (data[k] as string) : "—");
    switch (kind) {
      case "created":
        return ta("created", { stage: str("stage") });
      case "stage_changed":
        return ta("stage_changed", { from: str("from"), to: str("to") });
      case "imported":
        return ta("imported", { row: typeof data.rowNumber === "number" ? data.rowNumber : 0 });
      case "inbound":
      case "re_enquiry": {
        const routed = typeof data.routedBy === "string" ? data.routedBy : null;
        const text = ta(kind, { source: str("sourceName") });
        return routed && ["sticky", "rule", "fallback", "none"].includes(routed)
          ? `${text} · ${tr(routed as "sticky")}`
          : text;
      }
      case "task_added":
      case "task_done":
        return ta(kind, { title: str("title") });
      case "visit_scheduled":
        return ta("visit_scheduled", {
          when: typeof data.at === "string" ? formatDateTime(data.at) : "—",
        });
      case "visit_updated": {
        const status = str("status");
        return ta("visit_updated", {
          status: (VISIT_STATUSES as readonly string[]).includes(status)
            ? tv(`status.${status as VisitStatus}`).toLowerCase()
            : status,
        });
      }
      case "call": {
        const o = str("outcome");
        return ta("call", {
          outcome: (CALL_OUTCOMES as readonly string[]).includes(o)
            ? tc(`outcomes.${o as CallOutcome}`)
            : o,
        });
      }
      case "whatsapp_in":
        return ta("whatsapp_in");
      case "whatsapp":
        if (data.reply === true) return ta("whatsappReply");
        return str("campaign")
          ? ta("whatsappCampaign", { template: str("template"), campaign: str("campaign") })
          : ta("whatsapp", { template: str("template") });
      case "campaign":
        return ta("campaign", { campaign: str("campaign") });
      case "quote":
        return str("sent") === "email"
          ? ta("quoteEmailed", { number: str("number") })
          : ta("quote", { number: str("number"), unit: str("unit") });
      case "shared":
        return ta("shared", { count: typeof data.count === "number" ? data.count : 0 });
      case "lease": {
        const event = str("event");
        return ta(
          event === "renewed"
            ? "leaseRenewed"
            : event === "ended"
              ? "leaseEnded"
              : event === "cancelled"
                ? "leaseCancelled"
                : "leaseSigned",
          { unit: str("unit"), date: str("endOn") ? formatDate(str("endOn")) : "" },
        );
      }
      case "referral":
        return ta(str("via") === "staff" ? "referralStaff" : "referral", {
          name: str("referrer"),
          code: str("code"),
        });
      case "eoi": {
        const v = { queue: str("queue"), project: str("project") };
        return str("event") === "converted"
          ? ta("eoiConverted", { ...v, unit: str("unit") })
          : str("event") === "refunded"
            ? ta("eoiRefunded", v)
            : ta("eoiRecorded", v);
      }
      case "demand": {
        const amount = /^\d+$/.test(str("amountPaise"))
          ? formatINR(BigInt(str("amountPaise")))
          : "";
        return ta("demandRaised", {
          label: str("label"),
          amount,
          stage: str("stage"),
          date: str("dueOn") === "—" ? "" : formatDate(str("dueOn")),
        });
      }
      case "resale": {
        const v = {
          unit: str("unit"),
          amount: /^\d+$/.test(str("amountPaise")) ? formatINR(BigInt(str("amountPaise"))) : "",
        };
        const key = {
          offer_made: "resaleOffer",
          countered: "resaleCounter",
          accepted: "resaleAccepted",
          declined: "resaleDeclined",
          withdrawn: "resaleWithdrawn",
          sold_to_other: "resaleSoldOther",
          deal_started: "resaleDeal",
          agreement: "resaleAgreement",
          registered: "resaleRegistered",
          cancelled: "resaleCancelled",
        } as const;
        const e = str("event");
        return ta(e in key ? key[e as keyof typeof key] : "resaleOffer", v);
      }
      case "possession": {
        const event = str("event");
        const room = (SNAG_ROOMS as readonly string[]).includes(str("room"))
          ? tRoom(str("room") as SnagRoom)
          : "";
        return event === "handed_over"
          ? ta("possessionHandedOver", { date: str("on") === "—" ? "" : formatDate(str("on")) })
          : event === "snag_reported"
            ? ta("possessionSnagReported", { room })
            : ta("possessionSnagFixed", { room });
      }
      case "updated":
      case "reassigned":
      case "note_added":
      case "attachment_added":
      case "attachment_removed":
      case "merged":
      case "contact_updated":
        return ta(kind);
      default:
        return kind;
    }
  };
}
