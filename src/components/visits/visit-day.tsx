"use client";
import { Check, Copy, MapPin, Navigation, Star } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { checkInAction, startVisitAction, visitRatingLinkAction } from "@/server/actions/followups";
import { ONSITE_METERS, formatDistance, type VisitStage } from "@/lib/visit-day";
import type { VisitItem } from "@/components/followups/rows";

/** M31: where an open visit stands today, as a chip. */
export function VisitStageChip({ stage }: { stage: VisitStage }) {
  const t = useTranslations("visits.stage");
  return (
    <span data-testid="visit-stage">
      <StatusChip tone={stage === "at_site" ? "emerald" : "amber"}>{t(stage)}</StatusChip>
    </span>
  );
}

/** The check-in line: how far from the site, or that location was not shared. */
export function CheckinNote({ v }: { v: VisitItem }) {
  const t = useTranslations("visits");
  if (!v.arrivedAt) return null;
  if (v.checkinNoLocation || v.checkinDistanceM == null)
    return <span className="text-ink-muted">· {t("noLocation")}</span>;
  const near = v.checkinDistanceM <= ONSITE_METERS;
  const distance = formatDistance(v.checkinDistanceM);
  return (
    <span className={near ? "text-brand-700" : "text-amber-700"}>
      · {near ? t("near", { distance }) : t("far", { distance })}
    </span>
  );
}

/** The phone's position once, or null when it is off, refused or slow. */
function currentPosition(): Promise<{ lat: number; lng: number; accuracy: number } | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) =>
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 },
    ),
  );
}

/** "On my way" and "Check in" for the agent's visit of the day. */
export function VisitDayButtons({ v }: { v: VisitItem }) {
  const t = useTranslations("visits");
  const { run, pending, error } = useRun();
  const [locating, setLocating] = useState(false);
  const [noFix, setNoFix] = useState(false);
  const checkIn = async () => {
    setLocating(true);
    const position = await currentPosition();
    setLocating(false);
    setNoFix(!position);
    run(() => checkInAction({ visitId: v.id, position }));
  };
  return (
    <>
      {!v.stage ? (
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() => run(() => startVisitAction({ visitId: v.id }))}
        >
          <Navigation className="size-4" aria-hidden />
          {t("onMyWay")}
        </Button>
      ) : null}
      {v.stage !== "at_site" ? (
        <Button disabled={pending || locating} onClick={checkIn} data-testid="visit-checkin">
          <MapPin className="size-4" aria-hidden />
          {locating ? t("checkingIn") : t("checkIn")}
        </Button>
      ) : null}
      {noFix && v.stage === "at_site" ? (
        <p className="text-ink-muted w-full text-[12px]">{t("locationDenied")}</p>
      ) : null}
      {error ? <p className="w-full text-[12px] text-rose-700">{error}</p> : null}
    </>
  );
}

/** A finished visit: the buyer's own rating, or a way to copy their rating link. */
export function BuyerRatingLine({ v, canManage }: { v: VisitItem; canManage: boolean }) {
  const t = useTranslations("visits");
  const [copied, setCopied] = useState(false);
  const { run, pending, error } = useRun();
  if (v.buyerRating)
    return (
      <p className="text-ink-soft text-[13px]" data-testid="buyer-rating">
        <span className="inline-flex items-center gap-1 font-medium text-amber-700">
          <Star className="size-3.5 fill-current" aria-hidden />
          {t("buyerRated", { n: v.buyerRating })}
        </span>
        {v.buyerComment ? <span className="text-ink-muted"> · “{v.buyerComment}”</span> : null}
      </p>
    );
  if (!canManage || !v.ratingOpen) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-[12px]">
      <button
        type="button"
        disabled={pending}
        className="text-brand-700 focus-visible:ring-brand-600 inline-flex min-h-10 items-center gap-1 rounded-xl underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:outline-none"
        onClick={() =>
          run(async () => {
            const r = await visitRatingLinkAction({ visitId: v.id });
            if (r.ok) {
              await navigator.clipboard?.writeText(r.data.url).catch(() => undefined);
              setCopied(true);
            }
            return r;
          })
        }
      >
        {copied ? (
          <Check className="size-3.5" aria-hidden />
        ) : (
          <Copy className="size-3.5" aria-hidden />
        )}
        {copied ? t("copied") : t("copyRating")}
      </button>
      {error ? <span className="text-rose-700">{error}</span> : null}
    </div>
  );
}

/** The chips and next step from the finishing form. */
export function VisitFeedbackLine({ v }: { v: VisitItem }) {
  const t = useTranslations("visits");
  const liked = v.liked ?? [];
  const concerns = v.concerns ?? [];
  if (!liked.length && !concerns.length && !v.nextStep) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
      {liked.map((l) => (
        <span key={`l-${l}`} className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-800">
          + {t(`liked.${l}`)}
        </span>
      ))}
      {concerns.map((c) => (
        <span key={`c-${c}`} className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-800">
          − {t(`concern.${c}`)}
        </span>
      ))}
      {v.nextStep ? (
        <span className="text-brand-900 font-medium">
          {t("nextLabel", { step: t(`nextStep.${v.nextStep}`) })}
        </span>
      ) : null}
    </div>
  );
}
