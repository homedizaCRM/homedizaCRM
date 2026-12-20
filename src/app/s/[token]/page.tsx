import { Building2, CalendarClock, MapPin, ShieldCheck } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { StatusChip } from "@/components/crm/status-chip";
import { sharePage } from "@/server/queries/matching";
import { formatArea, formatDate, formatINR, formatRent } from "@/lib/format";
import { AMENITIES } from "@/lib/inventory-options";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Homes picked for you",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const isAmenity = (a: string) => (AMENITIES as readonly string[]).includes(a);

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTranslations("sharePage");
  const ti = await getTranslations("inventory");
  const data = await sharePage.run({ token }).catch(() => null);
  return (
    <div className="app-backdrop min-h-dvh">
      <header className="glass-dark relative overflow-hidden px-4 pt-10 pb-28 text-white sm:px-8">
        <div
          aria-hidden
          className="bg-mint/15 pointer-events-none absolute -right-24 -bottom-24 size-96 rounded-full blur-3xl"
        />
        <div className="mx-auto max-w-4xl">
          <p className="text-mint flex items-center gap-2 text-[13px] font-medium tracking-widest uppercase">
            <Building2 className="size-4" aria-hidden /> {data?.firmName}
          </p>
          <h1 className="mt-3 text-[30px] leading-tight font-semibold tracking-tight text-white sm:text-[36px]">
            {data ? t("title") : t("notFoundTitle")}
          </h1>
          {data ? (
            <>
              <p className="mt-1 text-[15px] text-white/80">
                {data.agentName
                  ? t("from", { agent: data.agentName, firm: data.firmName })
                  : t("firm", { firm: data.firmName })}
              </p>
              {data.note ? (
                <p className="glass-green mt-4 max-w-2xl rounded-2xl px-4 py-3 text-[15px] text-white/90">
                  {data.note}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      </header>
      <main className="mx-auto -mt-16 max-w-4xl px-4 pb-12 sm:px-8">
        {!data ? (
          <div className="glass-shine rounded-[var(--radius-card)] p-6 text-[15px]">
            {t("notFound")}
          </div>
        ) : (
          <>
            <ul className="grid gap-5 md:grid-cols-2" data-testid="share-units">
              {data.units.map((u) => (
                <li
                  key={u.id}
                  data-testid="share-unit"
                  className="glass-shine lift media-zoom flex flex-col overflow-hidden rounded-[var(--radius-card)] p-3"
                >
                  <div className="from-brand-700 via-brand-800 to-brand-950 relative flex h-44 items-end overflow-hidden rounded-[var(--radius-media)] bg-gradient-to-br p-4">
                    {u.photoId ? (
                      // eslint-disable-next-line @next/next/no-img-element -- short-lived grant, not optimisable
                      <img
                        src={`/api/share/${token}/photo/${u.photoId}`}
                        alt=""
                        className="absolute inset-0 size-full object-cover"
                      />
                    ) : (
                      <Building2
                        className="text-mint/60 absolute top-4 right-4 size-10"
                        aria-hidden
                      />
                    )}
                    <span className="relative flex flex-wrap gap-2">
                      {u.available ? (
                        <StatusChip tone="emerald">
                          {u.listingKind === "rental"
                            ? u.ready || !u.availableFrom
                              ? t("availableNow")
                              : t("availableFrom", { date: formatDate(u.availableFrom) })
                            : u.ready
                              ? t("readyToMove")
                              : u.possessionDate
                                ? t("possession", { date: formatDate(u.possessionDate) })
                                : ti("unitStatus.available")}
                        </StatusChip>
                      ) : (
                        <StatusChip tone="rose">{t("unavailable")}</StatusChip>
                      )}
                    </span>
                  </div>
                  <div className="flex flex-1 flex-col px-2 pt-3 pb-2">
                    <h2 className="text-brand-900 text-[18px] font-semibold tracking-tight">
                      {u.title}
                    </h2>
                    <p className="text-ink-muted mt-0.5 flex items-center gap-1 text-[13px]">
                      <MapPin className="size-3.5 shrink-0" aria-hidden />
                      {[u.locality, u.city].filter(Boolean).join(", ")}
                    </p>
                    <p className="text-ink-soft mt-2 text-[14px]">
                      {[
                        u.bhk ? `${u.bhk} BHK` : null,
                        ti(`propertyType.${u.propertyType}`),
                        u.carpetSqft ? t("carpet", { area: formatArea(u.carpetSqft) }) : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <p className="text-ink-muted text-[13px]">
                      {[
                        u.towerName ? t("tower", { name: u.towerName }) : null,
                        u.floor !== null ? t("floor", { n: u.floor }) : null,
                        u.facing ? t("facing", { facing: ti(`facing.${u.facing}`) }) : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <div className="mt-3">
                      <p className="text-price text-[22px] font-semibold">
                        {u.rentPaise !== null
                          ? formatRent(u.rentPaise)
                          : u.pricePaise !== null
                            ? formatINR(u.pricePaise)
                            : "—"}
                      </p>
                      {u.depositPaise !== null || u.furnishing ? (
                        <p className="text-ink-soft text-[13px]">
                          {[
                            u.depositPaise !== null
                              ? t("deposit", { amount: formatINR(u.depositPaise) })
                              : null,
                            u.furnishing ? ti(`rental.furnishings.${u.furnishing}`) : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      ) : null}
                      {u.allInPaise !== null ? (
                        <p className="text-ink-soft text-[13px]">
                          {t("allIn", { price: formatINR(u.allInPaise) })}
                        </p>
                      ) : null}
                    </div>
                    {u.amenities.length ? (
                      <ul className="mt-3 flex flex-wrap gap-1.5" aria-label={t("amenities")}>
                        {u.amenities.slice(0, 6).map((a) => (
                          <li
                            key={a}
                            className="bg-brand-50 text-brand-700 rounded-full px-2.5 py-0.5 text-[12px]"
                          >
                            {isAmenity(a) ? ti(`amenity.${a}`) : a}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4 text-[12px]">
                      {u.reraNumber ? (
                        <span className="text-ink-muted flex items-center gap-1 font-mono">
                          <ShieldCheck className="size-3.5" aria-hidden />
                          {t("rera", { number: u.reraNumber })}
                        </span>
                      ) : (
                        <span />
                      )}
                      {u.mapUrl ? (
                        <a
                          href={u.mapUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-brand-700 hover:text-brand-900 focus-visible:ring-brand-600 inline-flex min-h-10 items-center gap-1 rounded-xl px-2 font-medium focus-visible:ring-2 focus-visible:outline-none"
                        >
                          <MapPin className="size-3.5" aria-hidden /> {t("map")}
                        </a>
                      ) : null}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-ink-muted mt-6 text-center text-[12px]">{t("allInNote")}</p>
            <p className="text-ink-muted mt-2 flex items-center justify-center gap-1 text-[12px]">
              <CalendarClock className="size-3.5" aria-hidden />
              {t("validUntil", { date: formatDate(data.expiresAt) })}
            </p>
          </>
        )}
        <p className="text-ink-muted mt-6 text-center text-[12px]">{t("poweredBy")}</p>
      </main>
    </div>
  );
}
