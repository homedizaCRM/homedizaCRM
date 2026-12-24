"use client";
import { Globe, ImagePlus, Plus, Rss, Star, Trash2 } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { EmptyState } from "@/components/crm/blocks";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { useRun } from "@/components/leads/lead-panels";
import { CopyField } from "@/components/settings/sources";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import {
  coverListingPhotoAction,
  createFeedAction,
  listingStatusAction,
  removeListingPhotoAction,
  revokeFeedAction,
  saveListingAction,
  uploadListingPhotoAction,
} from "@/server/actions/portal-listings";
import type { PortalOverview, UnitListing } from "@/server/queries/portal-listings";
import { formatBhk, formatDateTime, formatINR, formatRent } from "@/lib/format";
import {
  DESCRIPTION_MAX,
  FEED_KINDS,
  HEADLINE_MAX,
  MAX_LISTING_PHOTOS,
  PORTALS,
  type FeedBlock,
  type FeedKind,
  type Portal,
  type PortalListingStatus,
} from "@/lib/portal-listings";

type Block = FeedBlock | null;

/** Draft (sky), on portals (emerald), live but held back (amber), paused (neutral). */
export function ListingStatusChip({
  status,
  block,
}: {
  status: PortalListingStatus;
  block: Block;
}) {
  const t = useTranslations("portals");
  const tone: ChipTone =
    status === "draft" ? "sky" : status === "paused" ? "neutral" : block ? "amber" : "emerald";
  const label = status === "live" && block ? t("status.held") : t(`status.${status}`);
  return <StatusChip tone={tone}>{label}</StatusChip>;
}

function Photo({ src, alt }: { src: string; alt: string }) {
  return (
    <span className="relative block aspect-[4/3] w-full overflow-hidden rounded-2xl bg-white/60">
      <Image
        src={src}
        alt={alt}
        fill
        unoptimized
        sizes="200px"
        className="object-cover transition-transform duration-300 group-hover:scale-[1.04] motion-reduce:transition-none"
      />
    </span>
  );
}

// ---- The card on a resale or rental home -----------------------------------------------------------

export function ListingCard({ d }: { d: UnitListing }) {
  const t = useTranslations("portals");
  const { run, pending, error, fieldErr } = useRun();
  const ids = useId();
  const l = d.listing;
  const [headline, setHeadline] = useState(l?.headline ?? "");
  const [description, setDescription] = useState(l?.description ?? "");
  const [showPrice, setShowPrice] = useState(l?.showPrice ?? true);
  const [saved, setSaved] = useState(false);
  const dirty =
    !l || headline !== l.headline || description !== l.description || showPrice !== l.showPrice;

  return (
    <Card className="mb-6 p-5" data-testid="portal-listing">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Globe className="size-5" aria-hidden /> {t("card.title")}
        </h2>
        {l ? (
          <span className="flex items-center gap-2">
            <span className="text-ink-muted text-[12px]">{l.ref}</span>
            <ListingStatusChip status={l.status} block={l.block} />
          </span>
        ) : null}
      </div>
      <p className="text-ink-soft mb-4 text-[13px]" data-testid="listing-why">
        {!l
          ? t("card.intro")
          : l.block
            ? t(`block.${l.block}`)
            : d.feeds
              ? t("card.onFeeds", { n: d.feeds })
              : t("card.noFeeds")}
      </p>
      {error ? (
        <Alert tone="error" className="mb-3">
          {error}
        </Alert>
      ) : null}
      {saved && !dirty ? (
        <Alert tone="success" className="mb-3">
          {t("card.saved")}
        </Alert>
      ) : null}

      {d.can.edit ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => saveListingAction({ unitId: d.unitId, headline, description, showPrice }),
              () => setSaved(true),
            );
          }}
        >
          <Field label={t("card.headline")} htmlFor={`${ids}-h`} error={fieldErr("headline")}>
            <Input
              id={`${ids}-h`}
              required
              maxLength={HEADLINE_MAX}
              value={headline}
              placeholder={t("card.headlineHint")}
              onChange={(e) => setHeadline(e.target.value)}
            />
          </Field>
          <Field label={t("card.description")} htmlFor={`${ids}-d`} error={fieldErr("description")}>
            <Textarea
              id={`${ids}-d`}
              rows={4}
              maxLength={DESCRIPTION_MAX}
              value={description}
              placeholder={t("card.descriptionHint")}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <label className="text-ink-soft flex min-h-10 items-center gap-3 text-[14px]">
            <Switch checked={showPrice} onCheckedChange={setShowPrice} />
            {d.kind === "rental" ? t("card.showRent") : t("card.showPrice")}
          </label>
          <p className="text-ink-muted text-[12px]">{t("card.noContact")}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={pending} disabled={!dirty}>
              {l ? t("card.save") : t("card.create")}
            </Button>
            {l && l.status !== "live" ? (
              <Button
                type="button"
                variant="outline"
                disabled={pending || dirty}
                onClick={() => run(() => listingStatusAction({ unitId: d.unitId, status: "live" }))}
              >
                {t("card.publish")}
              </Button>
            ) : null}
            {l?.status === "live" ? (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() =>
                  run(() => listingStatusAction({ unitId: d.unitId, status: "paused" }))
                }
              >
                {t("card.pause")}
              </Button>
            ) : null}
          </div>
        </form>
      ) : l ? (
        <div className="space-y-1 text-[14px]">
          <p className="text-ink font-medium">{l.headline}</p>
          {l.description ? (
            <p className="text-ink-soft whitespace-pre-line">{l.description}</p>
          ) : null}
        </div>
      ) : null}

      <ListingPhotos d={d} run={run} pending={pending} />
    </Card>
  );
}

function ListingPhotos({
  d,
  run,
  pending,
}: {
  d: UnitListing;
  run: ReturnType<typeof useRun>["run"];
  pending: boolean;
}) {
  const t = useTranslations("portals");
  const inputId = useId();
  if (!d.listing && !d.photos.length) return null;
  return (
    <section className="mt-5" aria-labelledby={`${inputId}-t`}>
      <h3 id={`${inputId}-t`} className="text-brand-900 mb-2 text-[15px] font-semibold">
        {t("photos.title", { n: d.photos.length, max: MAX_LISTING_PHOTOS })}
      </h3>
      {d.photos.length ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" data-testid="photos">
          {d.photos.map((p, i) => (
            <li key={p.id} className="group">
              <Photo src={p.src} alt={t("photos.alt", { n: i + 1 })} />
              <div className="mt-1 flex items-center justify-between gap-1">
                <span className="text-ink-muted text-[12px]">
                  {i === 0 ? t("photos.cover") : t("photos.number", { n: i + 1 })}
                </span>
                {d.can.edit ? (
                  <span className="flex">
                    {i > 0 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("photos.makeCover", { n: i + 1 })}
                        disabled={pending}
                        onClick={() => run(() => coverListingPhotoAction({ photoId: p.id }))}
                      >
                        <Star aria-hidden />
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t("photos.remove", { n: i + 1 })}
                      disabled={pending}
                      onClick={() =>
                        confirm(t("photos.removeConfirm")) &&
                        run(() => removeListingPhotoAction({ photoId: p.id }))
                      }
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-ink-muted text-[13px]">{t("photos.none")}</p>
      )}
      {d.can.edit && d.listing && d.photos.length < MAX_LISTING_PHOTOS ? (
        <label
          htmlFor={inputId}
          className="glass-inset text-brand-900 focus-within:ring-brand-600 mt-3 inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl px-4 text-[14px] font-medium focus-within:ring-2"
        >
          <ImagePlus className="size-4" aria-hidden /> {t("photos.add")}
          <input
            id={inputId}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            disabled={pending}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) run(() => uploadListingPhotoAction({ unitId: d.unitId, file }));
            }}
          />
        </label>
      ) : null}
    </section>
  );
}

// ---- Inventory → Portals --------------------------------------------------------------------------

const price = (kind: FeedKind, pricePaise: bigint | null, rentPaise: bigint | null) =>
  kind === "rental"
    ? rentPaise !== null
      ? formatRent(rentPaise)
      : "—"
    : pricePaise !== null
      ? formatINR(pricePaise)
      : "—";

export function PortalsView({ d }: { d: PortalOverview }) {
  const t = useTranslations("portals");
  const ti = useTranslations("inventory");
  return (
    <div className="space-y-6">
      <ul className="grid grid-cols-3 gap-3" aria-label={t("countsLabel")}>
        {(["onPortals", "live", "draft"] as const).map((k) => (
          <li key={k} className="glass-shine rounded-[var(--radius-card)] p-4">
            <p className="text-price text-[22px] font-semibold">{d.counts[k]}</p>
            <p className="text-ink-muted text-[12px]">{t(`counts.${k}`)}</p>
          </li>
        ))}
      </ul>

      <Card surface="solid" className="p-5" data-testid="portal-listings">
        <h2 className="text-brand-900 mb-3 text-xl font-semibold tracking-tight">
          {t("list.title")}
        </h2>
        {d.listings.length ? (
          <ul className="divide-line/70 divide-y">
            {d.listings.map((l) => (
              <li
                key={l.unitId}
                className="flex items-start gap-3 py-3 sm:items-center"
                data-testid="listing-row"
              >
                <span className="w-20 shrink-0 sm:w-24">
                  {l.coverSrc ? (
                    <Photo src={l.coverSrc} alt={l.headline} />
                  ) : (
                    <span className="bg-brand-50 text-ink-muted flex aspect-[4/3] items-center justify-center rounded-2xl text-[11px]">
                      {t("photos.noneShort")}
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <Link
                    href={`/inventory/units/${l.unitId}`}
                    className="text-brand-900 focus-visible:ring-brand-600 -my-2.5 line-clamp-2 rounded py-2.5 text-[15px] font-semibold hover:underline focus-visible:ring-2 focus-visible:outline-none"
                  >
                    {l.headline}
                  </Link>
                  <span className="text-ink-muted block truncate text-[12px]">
                    {[
                      l.ref,
                      ti(`listing.${l.kind}`),
                      l.bhk ? formatBhk([l.bhk]) : null,
                      l.place,
                      l.area,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {l.block && l.status === "live" ? (
                    <span className="block text-[12px] text-amber-800">
                      {t(`blockShort.${l.block}`)}
                    </span>
                  ) : null}
                  <span className="mt-1 flex flex-wrap items-center gap-2 sm:hidden">
                    <span className="text-price text-[14px] font-semibold">
                      {price(l.kind, l.pricePaise, l.rentPaise)}
                    </span>
                    <ListingStatusChip status={l.status} block={l.block} />
                  </span>
                </span>
                <span className="hidden shrink-0 flex-col items-end gap-1 sm:flex">
                  <span className="text-price text-[14px] font-semibold">
                    {price(l.kind, l.pricePaise, l.rentPaise)}
                  </span>
                  <ListingStatusChip status={l.status} block={l.block} />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={Globe} title={t("list.emptyTitle")} body={t("list.emptyBody")} />
        )}
      </Card>

      {d.unlisted.length && d.can.edit ? (
        <Card surface="solid" className="p-5" data-testid="unlisted">
          <h2 className="text-brand-900 mb-1 text-xl font-semibold tracking-tight">
            {t("unlisted.title")}
          </h2>
          <p className="text-ink-muted mb-3 text-[13px]">{t("unlisted.body")}</p>
          <ul className="divide-line/70 divide-y">
            {d.unlisted.map((u) => (
              <li key={u.unitId} className="flex flex-wrap items-center gap-3 py-2">
                <span className="text-ink min-w-0 flex-1 truncate text-[14px]">
                  {[ti(`listing.${u.kind}`), u.bhk ? formatBhk([u.bhk]) : null, u.place, u.area]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="text-price text-[14px] font-semibold">
                  {price(u.kind, u.pricePaise, u.rentPaise)}
                </span>
                <Link
                  href={`/inventory/units/${u.unitId}`}
                  className="text-brand-900 focus-visible:ring-brand-600 inline-flex h-10 items-center rounded-xl px-3 text-[14px] font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
                >
                  {t("unlisted.write")}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {d.feeds ? <FeedsCard feeds={d.feeds} /> : null}
    </div>
  );
}

type Feeds = NonNullable<PortalOverview["feeds"]>;

function FeedsCard({ feeds }: { feeds: Feeds }) {
  const t = useTranslations("portals");
  const [adding, setAdding] = useState(false);
  const [newUrl, setNewUrl] = useState<string | null>(null);
  const { run, pending, error } = useRun();
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const confirming = feeds.find((f) => f.id === confirmId);
  return (
    <Card className="p-5" data-testid="feeds">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-brand-900 flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Rss className="size-5" aria-hidden /> {t("feeds.title")}
        </h2>
        <Button type="button" variant="outline" onClick={() => setAdding(true)}>
          <Plus aria-hidden /> {t("feeds.add")}
        </Button>
      </div>
      <p className="text-ink-muted mb-4 text-[13px]">{t("feeds.body")}</p>
      {error ? (
        <Alert tone="error" className="mb-3">
          {error}
        </Alert>
      ) : null}
      {newUrl ? (
        <Alert tone="success" className="mb-3">
          {t("feeds.made")}
        </Alert>
      ) : null}
      {feeds.length ? (
        <ul className="space-y-4">
          {feeds.map((f) => (
            <li key={f.id} className="glass-inset rounded-2xl p-4" data-testid="feed-row">
              <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-ink text-[15px] font-semibold">{f.name}</p>
                  <p className="text-ink-muted text-[12px]">
                    {[
                      t(`portal.${f.portal}`),
                      f.kinds.map((k) => t(`kind.${k}`)).join(" + "),
                      t("feeds.listings", { n: f.listings }),
                      f.lastFetchedAt
                        ? t("feeds.lastRead", { at: formatDateTime(f.lastFetchedAt) })
                        : t("feeds.neverRead"),
                    ].join(" · ")}
                  </p>
                  <p className="text-ink-muted text-[12px]">
                    {t("feeds.contact", { name: f.contactName, phone: f.contactPhone })}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setConfirmId(f.id)}
                  aria-label={t("feeds.switchOffNamed", { name: f.name })}
                >
                  {t("feeds.switchOff")}
                </Button>
              </div>
              <CopyField id={`feed-${f.id}`} label={t("feeds.link")} value={f.url} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-ink-muted text-[14px]">{t("feeds.none")}</p>
      )}
      {adding ? (
        <NewFeedDialog
          onClose={() => setAdding(false)}
          onMade={(url) => {
            setAdding(false);
            setNewUrl(url);
          }}
        />
      ) : null}
      {confirming ? (
        <Dialog open onOpenChange={(v) => !v && setConfirmId(null)}>
          <DialogContent
            title={t("feeds.switchOffTitle", { name: confirming.name })}
            description={t("feeds.switchOffBody")}
          >
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setConfirmId(null)}>
                {t("feeds.keep")}
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={pending}
                onClick={() =>
                  run(
                    () => revokeFeedAction({ id: confirming.id }),
                    () => setConfirmId(null),
                  )
                }
              >
                {t("feeds.switchOff")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </Card>
  );
}

function NewFeedDialog({
  onClose,
  onMade,
}: {
  onClose: () => void;
  onMade: (url: string) => void;
}) {
  const t = useTranslations("portals");
  const { run, pending, error, fieldErr } = useRun();
  const [portal, setPortal] = useState<Portal>("99acres");
  const [name, setName] = useState("");
  const [kinds, setKinds] = useState<FeedKind[]>(["resale", "rental"]);
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={t("new.title")} description={t("new.body")}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const r = await createFeedAction({
                portal,
                name: name || t(`portal.${portal}`),
                kinds,
                contactName,
                contactPhone,
              });
              if (r.ok) onMade(r.data.url);
              return r;
            });
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("new.portal")} htmlFor="feed-portal">
              <Select
                id="feed-portal"
                value={portal}
                onChange={(e) => setPortal(e.target.value as Portal)}
              >
                {PORTALS.map((p) => (
                  <option key={p} value={p}>
                    {t(`portal.${p}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("new.name")} htmlFor="feed-name" error={fieldErr("name")}>
              <Input
                id="feed-name"
                maxLength={80}
                value={name}
                placeholder={t(`portal.${portal}`)}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
          </div>
          <fieldset>
            <legend className="text-ink mb-1 text-[13px] font-medium">{t("new.kinds")}</legend>
            <div className="flex flex-wrap gap-4">
              {FEED_KINDS.map((k) => (
                <label
                  key={k}
                  className="text-ink-soft flex min-h-10 items-center gap-2 text-[14px]"
                >
                  <input
                    type="checkbox"
                    className="accent-brand-700 size-4"
                    checked={kinds.includes(k)}
                    onChange={(e) =>
                      setKinds((prev) =>
                        e.target.checked ? [...prev, k] : prev.filter((x) => x !== k),
                      )
                    }
                  />
                  {t(`kind.${k}`)}
                </label>
              ))}
            </div>
            {fieldErr("kinds") ? (
              <p className="text-[12px] text-rose-700">{fieldErr("kinds")}</p>
            ) : null}
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label={t("new.contactName")}
              htmlFor="feed-cname"
              error={fieldErr("contactName")}
            >
              <Input
                id="feed-cname"
                required
                maxLength={80}
                value={contactName}
                placeholder={t("new.contactNameHint")}
                onChange={(e) => setContactName(e.target.value)}
              />
            </Field>
            <Field
              label={t("new.contactPhone")}
              htmlFor="feed-cphone"
              error={fieldErr("contactPhone")}
            >
              <Input
                id="feed-cphone"
                required
                inputMode="tel"
                maxLength={20}
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("new.cancel")}
            </Button>
            <Button type="submit" loading={pending}>
              {t("new.make")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** For /design: the status chips. */
export function ListingChipsDemo() {
  return (
    <div className="flex flex-wrap gap-2">
      <ListingStatusChip status="draft" block="draft" />
      <ListingStatusChip status="live" block={null} />
      <ListingStatusChip status="live" block="unavailable" />
      <ListingStatusChip status="paused" block="paused" />
    </div>
  );
}
