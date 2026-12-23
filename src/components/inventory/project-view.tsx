"use client";
import {
  Archive,
  ArrowLeft,
  CalendarClock,
  Check,
  ExternalLink,
  FileText,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { StatusChip } from "@/components/crm/status-chip";
import { MandateNote } from "./mandates";
import { ProjectSharingPanel } from "./sharing";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Card, CardBody } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EoiBoard } from "@/components/inventory/eoi";
import type { EoiBoardData } from "@/server/queries/eoi";
import { ConstructionBoard } from "@/components/inventory/construction";
import type { ConstructionData } from "@/server/queries/construction";
import {
  CustomFieldsPanel,
  type CustomPanelData,
} from "@/components/custom-fields/custom-fields-panel";
import {
  activatePriceSheetAction,
  applyPriceSheetAction,
  archiveProjectAction,
  removeMediaAction,
  uploadMediaAction,
} from "@/server/actions/inventory";
import type { ProjectSharing } from "@/server/queries/sharing";
import type { ProjectDetail } from "@/server/queries/inventory";
import {
  formatBhk,
  formatDate,
  formatINRFull,
  formatPerSqft,
  formatPriceRange,
} from "@/lib/format";
import { mapLink } from "@/lib/geo";
import { AMENITIES, MEDIA_KINDS, type MediaKind } from "@/lib/inventory-options";
import { formatBps, type SheetInput } from "@/lib/pricing";
import {
  emptySheet,
  PriceSheetDialog,
  ProjectDialog,
  typedAmount,
  type SheetDraft,
} from "./dialogs";
import { StackingPlan } from "./stacking-plan";

type Sheet = ProjectDetail["sheets"][number];

const toSheet = (s: Sheet): SheetInput => ({
  basis: s.basis,
  baseRatePaise: s.baseRatePaise,
  floorRisePaise: s.floorRisePaise,
  floorRiseFrom: s.floorRiseFrom,
  charges: s.charges.map((c) => ({
    label: c.label,
    kind: c.kind,
    amountPaise: BigInt(c.amountPaise),
  })),
  gstBps: s.gstBps,
  stampDutyBps: s.stampDutyBps,
});

export function ProjectView({
  d,
  today,
  custom,
  sharing,
  tab,
  eoi,
  construction,
}: {
  /** M45: construction stages and site updates. */
  construction?: ConstructionData | null;
  /** M43: the project's pre-launch EOIs (shown while pre-launch, open, or once any exist). */
  eoi?: EoiBoardData | null;
  d: ProjectDetail;
  today: string;
  custom?: CustomPanelData | null;
  /** M18: live links and partner hold requests (only for those who may share). */
  sharing?: ProjectSharing | null;
  tab?: "partners" | "eoi" | "construction";
}) {
  const t = useTranslations("inventory");
  const tk = useTranslations("inventory.kpi");
  const tt = useTranslations("inventory.projectTabs");
  const { run, error } = useRun();
  const [edit, setEdit] = useState(false);
  const p = d.project;
  const active = d.sheets.find((s) => s.active) ?? null;
  const sheet = useMemo(() => (active ? toSheet(active) : null), [active]);
  const isAmenity = (a: string) => (AMENITIES as readonly string[]).includes(a);
  const photo = d.media.find((m) => m.kind === "photo");
  return (
    <div className="space-y-6">
      <Link
        href="/inventory"
        className="text-ink-soft hover:text-brand-900 inline-flex h-10 items-center gap-1.5 text-[14px]"
      >
        <ArrowLeft className="size-4" aria-hidden /> {t("back")}
      </Link>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <section className="glass-green relative overflow-hidden rounded-[var(--radius-card)] p-6 text-white sm:p-8">
        {photo && d.storage ? (
          // eslint-disable-next-line @next/next/no-img-element -- private, presigned, short-lived
          <img
            src={`/api/inventory/media/${photo.id}`}
            alt=""
            className="absolute inset-0 size-full object-cover opacity-25"
          />
        ) : null}
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex flex-wrap gap-2">
              <StatusChip status={p.status}>{t(`status.${p.status}`)}</StatusChip>
              {p.archived ? <StatusChip tone="neutral">{t("archived")}</StatusChip> : null}
              {d.mandate ? <MandateNote m={d.mandate} /> : null}
            </div>
            <h1 className="mt-3 text-2xl font-semibold tracking-tight text-white sm:text-[30px]">
              {p.name}
            </h1>
            <p className="mt-1 flex items-start gap-1.5 text-[14px] text-white/75">
              <MapPin className="text-mint mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                {p.locality}, {p.city}
                {p.developerName ? <> · {t("by", { developer: p.developerName })}</> : null}
              </span>
            </p>
            {p.reraNumber ? (
              <p className="mt-2 flex items-center gap-1.5 text-[12px] text-white/70">
                <ShieldCheck className="text-mint size-3.5" aria-hidden /> {t("rera")}{" "}
                <span className="font-mono">{p.reraNumber}</span>
              </p>
            ) : null}
          </div>
          {d.can.manage ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="onDark" onClick={() => setEdit(true)}>
                <Pencil aria-hidden /> {t("editProject")}
              </Button>
              <Button
                variant="onDark"
                onClick={() =>
                  (p.archived || confirm(t("archiveConfirm"))) &&
                  run(() => archiveProjectAction({ projectId: p.id, archived: !p.archived }))
                }
              >
                <Archive aria-hidden /> {p.archived ? t("restore") : t("archive")}
              </Button>
            </div>
          ) : null}
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {(["available", "hold", "booked", "sold"] as const).map((s) => (
          <Card key={s}>
            <CardBody className="p-4">
              <p className="text-ink-muted text-[12px]">{tk(s)}</p>
              <p className="text-kpi text-brand-900 font-semibold" data-testid={`kpi-${s}`}>
                {d.counts[s] ?? 0}
              </p>
            </CardBody>
          </Card>
        ))}
        <Card>
          <CardBody className="p-4">
            <p className="text-ink-muted text-[12px]">{tk("price")}</p>
            <p className="text-price text-[15px] font-semibold tracking-tight whitespace-nowrap xl:text-[17px]">
              {formatPriceRange(p.minPricePaise, p.maxPricePaise) || "—"}
            </p>
            <p className="text-ink-muted text-[12px]">{formatBhk(p.bhkOptions)}</p>
          </CardBody>
        </Card>
        <Card>
          <CardBody className="p-4">
            <p className="text-ink-muted flex items-center gap-1 text-[12px]">
              <CalendarClock className="size-3.5" aria-hidden /> {tk("possession")}
            </p>
            <p className="text-brand-900 text-[17px] font-semibold">
              {p.possessionDate ? formatDate(p.possessionDate) : "—"}
            </p>
          </CardBody>
        </Card>
      </div>

      <Tabs
        defaultValue={
          tab === "partners" && sharing
            ? "partners"
            : tab === "eoi" && eoi
              ? "eoi"
              : tab === "construction" && construction
                ? "construction"
                : "units"
        }
      >
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTrigger value="units">{tt("units")}</TabsTrigger>
          <TabsTrigger value="details">{tt("details")}</TabsTrigger>
          <TabsTrigger value="pricing">{tt("pricing")}</TabsTrigger>
          <TabsTrigger value="media">{tt("media")}</TabsTrigger>
          {eoi ? (
            <TabsTrigger value="eoi">
              {tt("eoi")}
              {eoi.kpis.active ? (
                <span className="text-brand-800 ml-1.5 text-[12px] tabular-nums">
                  {eoi.kpis.active}
                </span>
              ) : null}
            </TabsTrigger>
          ) : null}
          {construction ? (
            <TabsTrigger value="construction">
              {tt("construction")}
              {construction.progress.total ? (
                <span className="text-brand-800 ml-1.5 text-[12px] tabular-nums">
                  {construction.progress.done}/{construction.progress.total}
                </span>
              ) : null}
            </TabsTrigger>
          ) : null}
          {sharing ? (
            <TabsTrigger value="partners">
              {tt("partners")}
              {sharing.requests.some((r) => r.status === "pending") ? (
                <span className="ml-1.5 inline-flex size-2 rounded-full bg-amber-500" aria-hidden />
              ) : null}
            </TabsTrigger>
          ) : null}
        </TabsList>
        <TabsContent value="units" className="mt-4">
          <Card>
            <CardBody>
              <StackingPlan d={d} sheet={sheet} />
            </CardBody>
          </Card>
        </TabsContent>
        <TabsContent value="details" className="mt-4">
          <DetailsPanel d={d} isAmenity={isAmenity} />
          {custom ? (
            <CustomFieldsPanel entity="project" id={p.id} data={custom} className="mt-4" />
          ) : null}
        </TabsContent>
        <TabsContent value="pricing" className="mt-4">
          <PricingPanel d={d} today={today} />
        </TabsContent>
        <TabsContent value="media" className="mt-4">
          <MediaPanel d={d} />
        </TabsContent>
        {eoi ? (
          <TabsContent value="eoi" className="mt-4">
            <EoiBoard d={eoi} today={today} />
          </TabsContent>
        ) : null}
        {construction ? (
          <TabsContent value="construction" className="mt-4">
            <ConstructionBoard d={construction} today={today} />
          </TabsContent>
        ) : null}
        {sharing ? (
          <TabsContent value="partners" className="mt-4">
            <ProjectSharingPanel projectId={p.id} d={sharing} />
          </TabsContent>
        ) : null}
      </Tabs>

      {edit ? (
        <ProjectDialog
          open
          onOpenChange={setEdit}
          developers={d.developers}
          initial={{
            id: p.id,
            name: p.name,
            developerId: p.developerId ?? "",
            locality: p.locality,
            city: p.city,
            address: p.address ?? "",
            reraNumber: p.reraNumber ?? "",
            status: p.status,
            propertyType: p.propertyType,
            possessionDate: p.possessionDate ?? "",
            description: p.description ?? "",
            amenities: p.amenities,
            mapPin: p.lat !== null && p.lng !== null ? `${p.lat}, ${p.lng}` : "",
            minPrice: typedAmount(p.minPricePaise),
            maxPrice: typedAmount(p.maxPricePaise),
            bhkOptions: p.bhkOptions,
            hasUnits: d.units.length > 0,
          }}
        />
      ) : null}
    </div>
  );
}

function DetailsPanel({ d, isAmenity }: { d: ProjectDetail; isAmenity: (a: string) => boolean }) {
  const t = useTranslations("inventory");
  const td = useTranslations("inventory.details");
  const p = d.project;
  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <Card>
        <CardBody className="space-y-5">
          <section>
            <h2 className="text-brand-900 mb-2 text-[17px] font-semibold">{td("about")}</h2>
            <p className="text-ink-soft text-[15px] whitespace-pre-line">
              {p.description || td("noDescription")}
            </p>
          </section>
          <section>
            <h2 className="text-brand-900 mb-2 text-[17px] font-semibold">{td("amenities")}</h2>
            {p.amenities.length ? (
              <ul className="flex flex-wrap gap-2">
                {p.amenities.map((a) => (
                  <li
                    key={a}
                    className="bg-brand-50 text-brand-900 border-brand-100 inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px]"
                  >
                    <Check className="text-brand-600 size-3.5" aria-hidden />
                    {isAmenity(a) ? t(`amenity.${a}`) : a}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-ink-muted text-[14px]">{td("noAmenities")}</p>
            )}
          </section>
        </CardBody>
      </Card>
      <Card>
        <CardBody className="space-y-4 text-[14px]">
          <section>
            <h2 className="text-brand-900 mb-2 text-[17px] font-semibold">{td("location")}</h2>
            <p className="text-ink">{p.address ?? `${p.locality}, ${p.city}`}</p>
            {p.lat !== null && p.lng !== null ? (
              <a
                href={mapLink({ lat: p.lat, lng: p.lng })}
                target="_blank"
                rel="noopener noreferrer"
                className="text-brand-700 focus-visible:ring-brand-600 mt-2 inline-flex h-10 items-center gap-1.5 rounded-xl font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
              >
                <MapPin className="size-4" aria-hidden /> {td("openMap")}
                <ExternalLink className="size-3.5" aria-hidden />
              </a>
            ) : (
              <p className="text-ink-muted mt-1 text-[13px]">{td("noPin")}</p>
            )}
          </section>
          <dl className="space-y-2">
            <div>
              <dt className="text-ink-muted text-[12px]">{td("rera")}</dt>
              <dd className="font-mono text-[13px]">{p.reraNumber ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-ink-muted text-[12px]">{td("developer")}</dt>
              <dd>{p.developerName ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-ink-muted text-[12px]">{t("form.type")}</dt>
              <dd>{t(`propertyType.${p.propertyType}`)}</dd>
            </div>
          </dl>
        </CardBody>
      </Card>
    </div>
  );
}

const sheetDraft = (s: Sheet): SheetDraft => ({
  id: s.id,
  name: s.name,
  effectiveFrom: s.effectiveFrom,
  basis: s.basis,
  baseRate: typedAmount(s.baseRatePaise),
  floorRise: s.floorRisePaise > 0n ? typedAmount(s.floorRisePaise) : "",
  floorRiseFrom: String(s.floorRiseFrom),
  charges: s.charges.map((c) => ({
    label: c.label,
    kind: c.kind,
    amount: typedAmount(BigInt(c.amountPaise)),
  })),
  gst: String(s.gstBps / 100),
  stampDuty: String(s.stampDutyBps / 100),
});

function PricingPanel({ d, today }: { d: ProjectDetail; today: string }) {
  const t = useTranslations("inventory.pricing");
  const { run, pending, error } = useRun();
  const [dialog, setDialog] = useState<SheetDraft | null>(null);
  const [applied, setApplied] = useState<number | null>(null);
  const manage = d.can.manage;
  return (
    <Card>
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
          {manage ? (
            <Button variant="secondary" onClick={() => setDialog(emptySheet(today))}>
              <Plus aria-hidden /> {t("add")}
            </Button>
          ) : null}
        </div>
        {error ? <Alert tone="error">{error}</Alert> : null}
        {applied !== null ? (
          <Alert tone="success">{t("applied", { changed: applied })}</Alert>
        ) : null}
        {!d.sheets.length ? (
          <p className="text-ink-muted text-[14px]">{t("none")}</p>
        ) : (
          <ul className="space-y-3">
            {d.sheets.map((s) => (
              <li key={s.id} className="glass-inset rounded-2xl p-4" data-testid="price-sheet">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-ink flex items-center gap-2 text-[15px] font-semibold">
                      {s.name}
                      {s.active ? <StatusChip tone="emerald">{t("active")}</StatusChip> : null}
                    </p>
                    <p className="text-ink-muted text-[12px]">
                      {t("effective")} {formatDate(s.effectiveFrom)} ·{" "}
                      {s.basis === "carpet" ? t("carpet") : t("super")}
                    </p>
                  </div>
                  {manage ? (
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="ghost" onClick={() => setDialog(sheetDraft(s))}>
                        <Pencil aria-hidden /> {t("edit")}
                      </Button>
                      {s.active ? (
                        <Button
                          size="sm"
                          loading={pending}
                          onClick={() =>
                            confirm(t("applyConfirm")) &&
                            run(async () => {
                              const r = await applyPriceSheetAction({ projectId: d.project.id });
                              if (r.ok) setApplied(r.data.changed);
                              return r;
                            })
                          }
                        >
                          <RefreshCw aria-hidden /> {t("apply")}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => run(() => activatePriceSheetAction({ sheetId: s.id }))}
                        >
                          {t("activate")}
                        </Button>
                      )}
                    </div>
                  ) : null}
                </div>
                <dl className="mt-3 grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-2">
                  <div className="flex justify-between gap-3">
                    <dt className="text-ink-muted">{t("baseRate")}</dt>
                    <dd className="text-price font-semibold">{formatPerSqft(s.baseRatePaise)}</dd>
                  </div>
                  {s.floorRisePaise > 0n ? (
                    <div className="flex justify-between gap-3">
                      <dt className="text-ink-muted">{t("floorRise")}</dt>
                      <dd>
                        {formatPerSqft(s.floorRisePaise)} · {s.floorRiseFrom}+
                      </dd>
                    </div>
                  ) : null}
                  {s.charges.map((c, i) => (
                    <div key={i} className="flex justify-between gap-3">
                      <dt className="text-ink-muted">{c.label}</dt>
                      <dd>
                        {c.kind === "per_sqft"
                          ? formatPerSqft(BigInt(c.amountPaise))
                          : formatINRFull(BigInt(c.amountPaise))}
                      </dd>
                    </div>
                  ))}
                  <div className="flex justify-between gap-3">
                    <dt className="text-ink-muted">{t("gst")}</dt>
                    <dd>{formatBps(s.gstBps)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-ink-muted">{t("stampDuty")}</dt>
                    <dd>{formatBps(s.stampDutyBps)}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        )}
        {dialog ? (
          <PriceSheetDialog
            open
            onOpenChange={(o) => !o && setDialog(null)}
            projectId={d.project.id}
            initial={dialog}
          />
        ) : null}
      </CardBody>
    </Card>
  );
}

function MediaPanel({ d }: { d: ProjectDetail }) {
  const t = useTranslations("inventory.media");
  const { run, pending, error, fieldErr } = useRun();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<MediaKind>("brochure");
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const photos = d.media.filter((m) => m.kind === "photo");
  const docs = d.media.filter((m) => m.kind !== "photo");
  return (
    <Card>
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
          {d.can.manage && d.storage ? (
            <Button variant="secondary" onClick={() => setOpen(true)}>
              <Upload aria-hidden /> {t("upload")}
            </Button>
          ) : null}
        </div>
        {error ? <Alert tone="error">{error}</Alert> : null}
        {!d.storage ? <Alert tone="info">{t("noStorage")}</Alert> : null}
        {!d.media.length ? <p className="text-ink-muted text-[14px]">{t("none")}</p> : null}
        {photos.length && d.storage ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {photos.map((m) => (
              <li key={m.id} className="group relative overflow-hidden rounded-2xl">
                {/* eslint-disable-next-line @next/next/no-img-element -- private, presigned, short-lived */}
                <img
                  src={`/api/inventory/media/${m.id}`}
                  alt={m.title}
                  className="aspect-[4/3] w-full object-cover transition-transform duration-300 group-hover:scale-[1.04] motion-reduce:transition-none"
                />
                <p className="text-ink-soft mt-1 truncate text-[12px]">{m.title}</p>
                {d.can.manage ? (
                  <button
                    type="button"
                    aria-label={`${t("remove")} ${m.title}`}
                    onClick={() =>
                      confirm(t("removeConfirm")) && run(() => removeMediaAction({ mediaId: m.id }))
                    }
                    className="focus-visible:ring-brand-600 absolute top-2 right-2 inline-flex size-10 items-center justify-center rounded-full bg-white/90 text-rose-700 shadow focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {docs.length ? (
          <ul className="divide-line divide-y">
            {docs.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 py-2.5">
                <span className="flex min-w-0 items-center gap-2">
                  <FileText className="text-brand-600 size-4 shrink-0" aria-hidden />
                  <span className="text-ink truncate text-[14px]">{m.title}</span>
                  <StatusChip tone="neutral" dot={false}>
                    {t(`kinds.${m.kind}`)}
                  </StatusChip>
                </span>
                <span className="flex shrink-0 gap-1">
                  {d.storage ? (
                    <Button asChild size="sm" variant="ghost">
                      <a
                        href={`/api/inventory/media/${m.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {t("open")}
                      </a>
                    </Button>
                  ) : null}
                  {d.can.manage ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-rose-700"
                      onClick={() =>
                        confirm(t("removeConfirm")) &&
                        run(() => removeMediaAction({ mediaId: m.id }))
                      }
                    >
                      {t("remove")}
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent title={t("upload")} description={t("hint")}>
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (file)
                  run(
                    () => uploadMediaAction({ projectId: d.project.id, kind, title, file }),
                    () => {
                      setOpen(false);
                      setTitle("");
                      setFile(null);
                    },
                  );
              }}
            >
              <div className="grid grid-cols-2 gap-3">
                <Field label={t("kind")} htmlFor="m-kind">
                  <Select
                    id="m-kind"
                    value={kind}
                    onChange={(e) => setKind(e.target.value as MediaKind)}
                  >
                    {MEDIA_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {t(`kinds.${k}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t("fileTitle")} htmlFor="m-title" error={fieldErr("title")}>
                  <Input
                    id="m-title"
                    required
                    maxLength={80}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </Field>
              </div>
              <Field label={t("file")} htmlFor="m-file" error={fieldErr("file")}>
                <Input
                  id="m-file"
                  type="file"
                  required
                  accept="application/pdf,image/jpeg,image/png,image/webp"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setFile(f);
                    if (f && !title) setTitle(f.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 80));
                  }}
                />
              </Field>
              <Button type="submit" className="w-full" loading={pending} disabled={!file}>
                {t("save")}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </CardBody>
    </Card>
  );
}
