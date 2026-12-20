"use client";
import { Download, FileSpreadsheet, Plus, Trash2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useRun } from "@/components/leads/lead-panels";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import {
  holdUnitAction,
  importUnitsAction,
  saveDeveloperAction,
  savePriceSheetAction,
  saveProjectAction,
  saveTowerAction,
  saveUnitAction,
} from "@/server/actions/inventory";
import { saveListingAction } from "@/server/actions/owners";
import type { UnitImportResult } from "@/server/domain/inventory";
import { cn } from "@/lib/cn";
import { formatArea, formatINR, formatINRFull, formatPerSqft, parseINR } from "@/lib/format";
import {
  AMENITIES,
  FACINGS,
  FURNISHINGS,
  HOLD_HOURS,
  PROJECT_STATUSES,
  PROPERTY_TYPES,
  type Facing,
  type Furnishing,
  type ProjectStatus,
  type PropertyType,
} from "@/lib/inventory-options";
import { formatBps, priceUnit, type SheetInput } from "@/lib/pricing";

export type Option = { id: string; name: string };

/** Paise → what a person would type back: "62 L", "1.2 Cr", "6500". */
export const typedAmount = (p: bigint | null | undefined) => {
  if (p === null || p === undefined) return "";
  // Exact: the short "1.2 Cr" form only when it parses back to the same paise.
  if (p % 100n !== 0n) return (Number(p) / 100).toFixed(2);
  const r = Number(p / 100n);
  for (const [unit, size] of [
    ["Cr", 1_00_00_000],
    ["L", 1_00_000],
  ] as const) {
    if (r < size) continue;
    const short = Number((r / size).toFixed(4));
    if (Math.round(short * size) === r) return `${short} ${unit}`;
  }
  return String(r);
};

const wide = "max-h-[90vh] max-w-2xl overflow-y-auto";

// ---- Developer ------------------------------------------------------------------------------------

export type DeveloperDraft = { id?: string; name: string; gstin: string; website: string };

export function DeveloperDialog({
  open,
  onOpenChange,
  initial,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initial?: DeveloperDraft;
}) {
  const t = useTranslations("inventory.developers");
  const { run, pending, error, fieldErr } = useRun();
  const [d, setD] = useState<DeveloperDraft>(initial ?? { name: "", gstin: "", website: "" });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={d.id ? t("edit") : t("add")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                saveDeveloperAction({
                  developerId: d.id ?? null,
                  name: d.name,
                  gstin: d.gstin,
                  website: d.website,
                }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <Field label={t("name")} htmlFor="dev-name" error={fieldErr("name")}>
            <Input
              id="dev-name"
              required
              maxLength={120}
              value={d.name}
              onChange={(e) => setD({ ...d, name: e.target.value })}
            />
          </Field>
          <Field label={t("gstin")} htmlFor="dev-gstin" error={fieldErr("gstin")}>
            <Input
              id="dev-gstin"
              maxLength={15}
              className="uppercase"
              value={d.gstin}
              onChange={(e) => setD({ ...d, gstin: e.target.value })}
            />
          </Field>
          <Field label={t("website")} htmlFor="dev-web" error={fieldErr("website")}>
            <Input
              id="dev-web"
              type="url"
              placeholder="https://"
              value={d.website}
              onChange={(e) => setD({ ...d, website: e.target.value })}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Project -----------------------------------------------------------------------------------------

export type ProjectDraft = {
  id?: string;
  name: string;
  developerId: string;
  locality: string;
  city: string;
  address: string;
  reraNumber: string;
  status: ProjectStatus;
  propertyType: PropertyType;
  possessionDate: string;
  description: string;
  amenities: string[];
  mapPin: string;
  minPrice: string;
  maxPrice: string;
  bhkOptions: number[];
  hasUnits?: boolean;
};

export const emptyProject: ProjectDraft = {
  name: "",
  developerId: "",
  locality: "",
  city: "Ahmedabad",
  address: "",
  reraNumber: "",
  status: "under_construction",
  propertyType: "apartment",
  possessionDate: "",
  description: "",
  amenities: [],
  mapPin: "",
  minPrice: "",
  maxPrice: "",
  bhkOptions: [],
};

export function ProjectDialog({
  open,
  onOpenChange,
  developers,
  initial,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  developers: Option[];
  initial?: ProjectDraft;
  onSaved?: (id: string) => void;
}) {
  const t = useTranslations("inventory");
  const tf = useTranslations("inventory.form");
  const { run, pending, error, fieldErr } = useRun();
  const [d, setD] = useState<ProjectDraft>(initial ?? emptyProject);
  const [custom, setCustom] = useState("");
  const toggle = (a: string) =>
    setD({
      ...d,
      amenities: d.amenities.includes(a) ? d.amenities.filter((x) => x !== a) : [...d.amenities, a],
    });
  const customAmenities = d.amenities.filter((a) => !(AMENITIES as readonly string[]).includes(a));
  const save = () =>
    run(
      async () => {
        const r = await saveProjectAction({
          projectId: d.id ?? null,
          name: d.name,
          developerId: d.developerId,
          locality: d.locality,
          city: d.city,
          address: d.address,
          reraNumber: d.reraNumber,
          status: d.status,
          propertyType: d.propertyType,
          possessionDate: d.possessionDate,
          description: d.description,
          amenities: d.amenities,
          mapPin: d.mapPin,
          minPrice: d.minPrice,
          maxPrice: d.maxPrice,
          bhkOptions: d.bhkOptions,
        });
        if (r.ok) onSaved?.(r.data.id);
        return r;
      },
      () => onOpenChange(false),
    );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={d.id ? t("editProject") : t("addProject")} className={wide}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tf("name")} htmlFor="p-name" error={fieldErr("name")}>
              <Input
                id="p-name"
                required
                maxLength={120}
                value={d.name}
                onChange={(e) => setD({ ...d, name: e.target.value })}
              />
            </Field>
            <Field label={tf("developer")} htmlFor="p-dev" error={fieldErr("developerId")}>
              <Select
                id="p-dev"
                value={d.developerId}
                onChange={(e) => setD({ ...d, developerId: e.target.value })}
              >
                <option value="">{tf("noDeveloper")}</option>
                {developers.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={tf("locality")} htmlFor="p-loc" error={fieldErr("locality")}>
              <Input
                id="p-loc"
                required
                maxLength={80}
                value={d.locality}
                onChange={(e) => setD({ ...d, locality: e.target.value })}
              />
            </Field>
            <Field label={tf("city")} htmlFor="p-city" error={fieldErr("city")}>
              <Input
                id="p-city"
                required
                maxLength={60}
                value={d.city}
                onChange={(e) => setD({ ...d, city: e.target.value })}
              />
            </Field>
            <Field label={tf("status")} htmlFor="p-status">
              <Select
                id="p-status"
                value={d.status}
                onChange={(e) => setD({ ...d, status: e.target.value as ProjectStatus })}
              >
                {PROJECT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {t(`status.${s}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={tf("type")} htmlFor="p-type">
              <Select
                id="p-type"
                value={d.propertyType}
                onChange={(e) => setD({ ...d, propertyType: e.target.value as PropertyType })}
              >
                {PROPERTY_TYPES.map((s) => (
                  <option key={s} value={s}>
                    {t(`propertyType.${s}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={tf("rera")}
              htmlFor="p-rera"
              hint={tf("reraHint")}
              error={fieldErr("reraNumber")}
            >
              <Input
                id="p-rera"
                maxLength={60}
                className="font-mono uppercase"
                value={d.reraNumber}
                onChange={(e) => setD({ ...d, reraNumber: e.target.value })}
              />
            </Field>
            <Field label={tf("possession")} htmlFor="p-poss" error={fieldErr("possessionDate")}>
              <Input
                id="p-poss"
                type="date"
                value={d.possessionDate}
                onChange={(e) => setD({ ...d, possessionDate: e.target.value })}
              />
            </Field>
          </div>
          <Field label={tf("address")} htmlFor="p-addr" error={fieldErr("address")}>
            <Input
              id="p-addr"
              maxLength={300}
              value={d.address}
              onChange={(e) => setD({ ...d, address: e.target.value })}
            />
          </Field>
          <Field
            label={tf("mapPin")}
            htmlFor="p-pin"
            hint={tf("mapPinHint")}
            error={fieldErr("mapPin")}
          >
            <Input
              id="p-pin"
              maxLength={2000}
              value={d.mapPin}
              onChange={(e) => setD({ ...d, mapPin: e.target.value })}
            />
          </Field>
          <Field label={tf("description")} htmlFor="p-desc" error={fieldErr("description")}>
            <Textarea
              id="p-desc"
              rows={3}
              maxLength={3000}
              value={d.description}
              onChange={(e) => setD({ ...d, description: e.target.value })}
            />
          </Field>
          <fieldset>
            <legend className="text-ink mb-2 text-[13px] font-medium">{tf("amenities")}</legend>
            <div className="flex flex-wrap gap-2">
              {AMENITIES.map((a) => {
                const on = d.amenities.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(a)}
                    className={cn(
                      "focus-visible:ring-brand-600 h-9 rounded-full border px-3 text-[13px] transition-colors focus-visible:ring-2 focus-visible:outline-none",
                      on
                        ? "border-brand-600 bg-brand-50 text-brand-900"
                        : "border-line text-ink-soft hover:border-brand-200 bg-white",
                    )}
                  >
                    {t(`amenity.${a}`)}
                  </button>
                );
              })}
              {customAmenities.map((a) => (
                <span
                  key={a}
                  className="border-brand-600 bg-brand-50 text-brand-900 inline-flex h-9 items-center gap-1 rounded-full border pr-1 pl-3 text-[13px]"
                >
                  {a}
                  <button
                    type="button"
                    aria-label={tf("removeAmenity", { name: a })}
                    onClick={() => toggle(a)}
                    className="hover:bg-brand-100 focus-visible:ring-brand-600 inline-flex size-7 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                </span>
              ))}
            </div>
            <div className="mt-2 flex gap-2">
              <Input
                aria-label={tf("addAmenity")}
                placeholder={tf("addAmenityPlaceholder")}
                maxLength={40}
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (custom.trim().length >= 2) {
                      toggle(custom.trim());
                      setCustom("");
                    }
                  }
                }}
              />
              <Button
                type="button"
                variant="secondary"
                disabled={custom.trim().length < 2}
                onClick={() => {
                  toggle(custom.trim());
                  setCustom("");
                }}
              >
                <Plus aria-hidden /> {tf("addAmenity")}
              </Button>
            </div>
          </fieldset>
          {!d.hasUnits ? (
            <div className="glass-inset space-y-3 rounded-2xl p-4">
              <p className="text-ink-muted text-[12px]">{tf("priceHint")}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={tf("minPrice")} htmlFor="p-min" error={fieldErr("minPrice")}>
                  <Input
                    id="p-min"
                    placeholder="60 L"
                    value={d.minPrice}
                    onChange={(e) => setD({ ...d, minPrice: e.target.value })}
                  />
                </Field>
                <Field label={tf("maxPrice")} htmlFor="p-max" error={fieldErr("maxPrice")}>
                  <Input
                    id="p-max"
                    placeholder="1.2 Cr"
                    value={d.maxPrice}
                    onChange={(e) => setD({ ...d, maxPrice: e.target.value })}
                  />
                </Field>
              </div>
              <fieldset>
                <legend className="text-ink mb-2 text-[13px] font-medium">{tf("bhk")}</legend>
                <div className="flex flex-wrap gap-2">
                  {[1, 2, 3, 4, 5].map((n) => {
                    const on = d.bhkOptions.includes(n);
                    return (
                      <button
                        key={n}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          setD({
                            ...d,
                            bhkOptions: on
                              ? d.bhkOptions.filter((x) => x !== n)
                              : [...d.bhkOptions, n].sort(),
                          })
                        }
                        className={cn(
                          "focus-visible:ring-brand-600 h-10 min-w-16 rounded-xl border px-3 text-[14px] focus-visible:ring-2 focus-visible:outline-none",
                          on
                            ? "border-brand-900 bg-brand-900 text-white"
                            : "border-line text-ink bg-white",
                        )}
                      >
                        {n} BHK
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            </div>
          ) : null}
          <Button type="submit" className="w-full" loading={pending}>
            {tf("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Tower ----------------------------------------------------------------------------------------

export type TowerDraft = { id?: string; name: string; totalFloors: string; possessionDate: string };

export function TowerDialog({
  open,
  onOpenChange,
  projectId,
  initial,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  projectId: string;
  initial?: TowerDraft;
}) {
  const t = useTranslations("inventory.towers");
  const { run, pending, error, fieldErr } = useRun();
  const [d, setD] = useState<TowerDraft>(
    initial ?? { name: "", totalFloors: "", possessionDate: "" },
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={d.id ? t("edit") : t("add")}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                saveTowerAction({
                  projectId,
                  towerId: d.id ?? null,
                  name: d.name,
                  totalFloors: d.totalFloors,
                  possessionDate: d.possessionDate,
                }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("name")} htmlFor="tw-name" error={fieldErr("name")}>
              <Input
                id="tw-name"
                required
                maxLength={40}
                placeholder="A"
                value={d.name}
                onChange={(e) => setD({ ...d, name: e.target.value })}
              />
            </Field>
            <Field label={t("floors")} htmlFor="tw-floors" error={fieldErr("totalFloors")}>
              <Input
                id="tw-floors"
                required
                inputMode="numeric"
                type="number"
                min={0}
                max={120}
                value={d.totalFloors}
                onChange={(e) => setD({ ...d, totalFloors: e.target.value })}
              />
            </Field>
          </div>
          <Field label={t("possession")} htmlFor="tw-poss" error={fieldErr("possessionDate")}>
            <Input
              id="tw-poss"
              type="date"
              value={d.possessionDate}
              onChange={(e) => setD({ ...d, possessionDate: e.target.value })}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Unit ---------------------------------------------------------------------------------------------

export type UnitDraft = {
  id?: string;
  listingKind: "primary" | "resale" | "rental";
  projectId: string;
  towerId: string;
  unitNumber: string;
  floor: string;
  bhk: string;
  propertyType: PropertyType;
  carpetSqft: string;
  superSqft: string;
  facing: Facing | "";
  price: string;
  society: string;
  locality: string;
  city: string;
  ageYears: string;
  parkings: string;
  notes: string;
  rent: string;
  deposit: string;
  maintenance: string;
  furnishing: Furnishing | "";
  availableFrom: string;
};

export const emptyUnit = (over: Partial<UnitDraft> = {}): UnitDraft => ({
  listingKind: "primary",
  projectId: "",
  towerId: "",
  unitNumber: "",
  floor: "",
  bhk: "",
  propertyType: "apartment",
  carpetSqft: "",
  superSqft: "",
  facing: "",
  price: "",
  society: "",
  locality: "",
  city: "Ahmedabad",
  ageYears: "",
  parkings: "",
  notes: "",
  rent: "",
  deposit: "",
  maintenance: "",
  furnishing: "",
  availableFrom: "",
  ...over,
});

export function UnitDialog({
  open,
  onOpenChange,
  initial,
  projects,
  towers,
  ownerId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initial: UnitDraft;
  /** Shown for resale units, which may sit in a known project. */
  projects?: Option[];
  /** Towers of the fixed project (primary units). */
  towers?: { id: string; name: string; totalFloors: number }[];
  /** M11: an owner's listing (rental or resale), saved through `listings.save`. */
  ownerId?: string;
}) {
  const t = useTranslations("inventory");
  const tu = useTranslations("inventory.unit");
  const tr = useTranslations("inventory.rental");
  const { run, pending, error, fieldErr } = useRun();
  const [d, setD] = useState<UnitDraft>(initial);
  // "resale" here means any home outside a project's own stock: resale and rental listings.
  const resale = d.listingKind !== "primary";
  const rental = d.listingKind === "rental";
  const set = (k: keyof UnitDraft) => (e: { target: { value: string } }) =>
    setD({ ...d, [k]: e.target.value });
  const fe = (k: string) => fieldErr(`unit.${k}`) ?? fieldErr(k);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={d.id ? tu("edit") : rental ? tr("add") : resale ? tu("addResale") : tu("add")}
        className={wide}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const unit = {
              listingKind: d.listingKind,
              projectId: d.projectId,
              towerId: d.towerId,
              unitNumber: d.unitNumber,
              floor: d.floor,
              bhk: d.bhk,
              propertyType: d.propertyType,
              carpetSqft: d.carpetSqft,
              superSqft: d.superSqft,
              facing: d.facing,
              price: rental ? "" : d.price,
              society: d.society,
              locality: d.locality,
              city: d.city,
              ageYears: d.ageYears,
              parkings: d.parkings,
              notes: d.notes,
              rent: d.rent,
              deposit: d.deposit,
              maintenance: d.maintenance,
              furnishing: d.furnishing,
              availableFrom: d.availableFrom,
            };
            run(
              () =>
                ownerId
                  ? saveListingAction({ ownerId, unitId: d.id ?? null, unit })
                  : saveUnitAction({ unitId: d.id ?? null, unit }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          {ownerId && !d.id ? (
            <fieldset>
              <legend className="text-ink-soft mb-1.5 text-[13px] font-medium">{tr("kind")}</legend>
              <div className="glass-inset inline-flex rounded-full p-1">
                {(["rental", "resale"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={d.listingKind === k}
                    onClick={() => setD({ ...d, listingKind: k })}
                    className={
                      d.listingKind === k
                        ? "bg-brand-900 inline-flex h-10 items-center rounded-full px-4 text-[13px] font-medium text-white"
                        : "text-ink-soft hover:text-brand-900 inline-flex h-10 items-center rounded-full px-4 text-[13px] font-medium"
                    }
                  >
                    {t(`listing.${k}`)}
                  </button>
                ))}
              </div>
            </fieldset>
          ) : null}
          {resale && projects ? (
            <Field label={tu("project")} htmlFor="u-project" error={fe("projectId")}>
              <Select id="u-project" value={d.projectId} onChange={set("projectId")}>
                <option value="">{tu("noProject")}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          {resale ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={tu("society")} htmlFor="u-soc" error={fe("society")}>
                <Input id="u-soc" maxLength={120} value={d.society} onChange={set("society")} />
              </Field>
              <Field label={tu("locality")} htmlFor="u-loc" error={fe("locality")}>
                <Input id="u-loc" maxLength={80} value={d.locality} onChange={set("locality")} />
              </Field>
              <Field label={tu("city")} htmlFor="u-city" error={fe("city")}>
                <Input id="u-city" maxLength={60} value={d.city} onChange={set("city")} />
              </Field>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {!resale && towers && towers.length ? (
              <Field label={tu("tower")} htmlFor="u-tower" error={fe("towerId")}>
                <Select id="u-tower" value={d.towerId} onChange={set("towerId")}>
                  <option value="">{tu("noTower")}</option>
                  {towers.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <Field label={tu("number")} htmlFor="u-num" error={fe("unitNumber")}>
              <Input
                id="u-num"
                required
                maxLength={30}
                value={d.unitNumber}
                onChange={set("unitNumber")}
              />
            </Field>
            <Field label={tu("floor")} htmlFor="u-floor" error={fe("floor")}>
              <Input
                id="u-floor"
                type="number"
                inputMode="numeric"
                min={-5}
                max={120}
                value={d.floor}
                onChange={set("floor")}
              />
            </Field>
            <Field label={tu("bhk")} htmlFor="u-bhk" error={fe("bhk")}>
              <Select id="u-bhk" value={d.bhk} onChange={set("bhk")}>
                <option value="">—</option>
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n} BHK
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label={tu("type")} htmlFor="u-type">
              <Select
                id="u-type"
                value={d.propertyType}
                onChange={(e) => setD({ ...d, propertyType: e.target.value as PropertyType })}
              >
                {PROPERTY_TYPES.map((s) => (
                  <option key={s} value={s}>
                    {t(`propertyType.${s}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={tu("carpet")} htmlFor="u-carpet" error={fe("carpetSqft")}>
              <Input
                id="u-carpet"
                inputMode="decimal"
                value={d.carpetSqft}
                onChange={set("carpetSqft")}
              />
            </Field>
            <Field label={tu("super")} htmlFor="u-super" error={fe("superSqft")}>
              <Input
                id="u-super"
                inputMode="decimal"
                value={d.superSqft}
                onChange={set("superSqft")}
              />
            </Field>
            <Field label={tu("facing")} htmlFor="u-facing">
              <Select
                id="u-facing"
                value={d.facing}
                onChange={(e) => setD({ ...d, facing: e.target.value as Facing | "" })}
              >
                <option value="">{tu("anyFacing")}</option>
                {FACINGS.map((f) => (
                  <option key={f} value={f}>
                    {t(`facing.${f}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {rental ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={tr("rent")} htmlFor="u-rent" hint={tr("rentHint")} error={fe("rent")}>
                <Input
                  id="u-rent"
                  required
                  inputMode="decimal"
                  placeholder="25000"
                  value={d.rent}
                  onChange={set("rent")}
                />
              </Field>
              <Field label={tr("deposit")} htmlFor="u-dep" error={fe("deposit")}>
                <Input
                  id="u-dep"
                  inputMode="decimal"
                  placeholder="1 L"
                  value={d.deposit}
                  onChange={set("deposit")}
                />
              </Field>
              <Field label={tr("maintenance")} htmlFor="u-maint" error={fe("maintenance")}>
                <Input
                  id="u-maint"
                  inputMode="decimal"
                  placeholder="2500"
                  value={d.maintenance}
                  onChange={set("maintenance")}
                />
              </Field>
              <Field label={tr("furnishing")} htmlFor="u-furn">
                <Select
                  id="u-furn"
                  value={d.furnishing}
                  onChange={(e) => setD({ ...d, furnishing: e.target.value as Furnishing | "" })}
                >
                  <option value="">—</option>
                  {FURNISHINGS.map((f) => (
                    <option key={f} value={f}>
                      {tr(`furnishings.${f}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={tr("availableFrom")} htmlFor="u-avail" error={fe("availableFrom")}>
                <Input
                  id="u-avail"
                  type="date"
                  value={d.availableFrom}
                  onChange={set("availableFrom")}
                />
              </Field>
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-3">
            {!rental ? (
              <Field
                label={tu("price")}
                htmlFor="u-price"
                hint={tu("priceHint")}
                error={fe("price")}
              >
                <Input id="u-price" placeholder="62 L" value={d.price} onChange={set("price")} />
              </Field>
            ) : null}
            {resale ? (
              <Field label={tu("age")} htmlFor="u-age" error={fe("ageYears")}>
                <Input
                  id="u-age"
                  type="number"
                  min={0}
                  max={100}
                  value={d.ageYears}
                  onChange={set("ageYears")}
                />
              </Field>
            ) : null}
            <Field label={tu("parkings")} htmlFor="u-park" error={fe("parkings")}>
              <Input
                id="u-park"
                type="number"
                min={0}
                max={20}
                value={d.parkings}
                onChange={set("parkings")}
              />
            </Field>
          </div>
          <Field label={tu("notes")} htmlFor="u-notes" error={fe("notes")}>
            <Textarea
              id="u-notes"
              rows={2}
              maxLength={1000}
              value={d.notes}
              onChange={set("notes")}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {tu("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Hold ---------------------------------------------------------------------------------------------

export function HoldDialog({
  open,
  onOpenChange,
  unitId,
  unitNumber,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  unitId: string;
  unitNumber: string;
}) {
  const tu = useTranslations("inventory.unit");
  const { run, pending, error } = useRun();
  const [hours, setHours] = useState<number>(24);
  const [note, setNote] = useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={`${tu("hold")} · ${unitNumber}`}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => holdUnitAction({ unitId, hours, note }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <fieldset>
            <legend className="text-ink mb-2 text-[13px] font-medium">{tu("holdFor")}</legend>
            <div className="flex flex-wrap gap-2">
              {HOLD_HOURS.map((h) => (
                <button
                  key={h}
                  type="button"
                  aria-pressed={hours === h}
                  onClick={() => setHours(h)}
                  className={cn(
                    "focus-visible:ring-brand-600 h-10 rounded-xl border px-4 text-[14px] focus-visible:ring-2 focus-visible:outline-none",
                    hours === h
                      ? "border-brand-900 bg-brand-900 text-white"
                      : "border-line text-ink bg-white",
                  )}
                >
                  {tu("hours", { n: h })}
                </button>
              ))}
            </div>
          </fieldset>
          <Field label={tu("holdNote")} htmlFor="hold-note">
            <Input
              id="hold-note"
              maxLength={200}
              placeholder={tu("holdNotePlaceholder")}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          <Button type="submit" className="w-full" loading={pending}>
            {tu("holdSave")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Price sheet ------------------------------------------------------------------------------------

export type SheetDraft = {
  id?: string;
  name: string;
  effectiveFrom: string;
  basis: "carpet" | "super";
  baseRate: string;
  floorRise: string;
  floorRiseFrom: string;
  charges: { label: string; kind: "per_sqft" | "fixed"; amount: string }[];
  gst: string;
  stampDuty: string;
};

export const emptySheet = (today: string): SheetDraft => ({
  name: "",
  effectiveFrom: today,
  basis: "carpet",
  baseRate: "",
  floorRise: "",
  floorRiseFrom: "5",
  charges: [],
  gst: "5",
  stampDuty: "4.9",
});

/** Draft → the calculator's input, or null while the numbers are incomplete. */
export function draftSheet(d: SheetDraft): SheetInput | null {
  const base = parseINR(d.baseRate);
  if (!base) return null;
  const pct = (v: string) => Math.round(Number(v || "0") * 100);
  return {
    basis: d.basis,
    baseRatePaise: base,
    floorRisePaise: parseINR(d.floorRise) ?? 0n,
    floorRiseFrom: Number(d.floorRiseFrom || "1"),
    charges: d.charges.flatMap((c) => {
      const amountPaise = parseINR(c.amount);
      return amountPaise ? [{ label: c.label, kind: c.kind, amountPaise }] : [];
    }),
    gstBps: pct(d.gst),
    stampDutyBps: pct(d.stampDuty),
  };
}

export function PriceBreakdownList({
  sheet,
  area,
  floor,
}: {
  sheet: SheetInput;
  area: number;
  floor: number;
}) {
  const t = useTranslations("inventory.pricing");
  const p = priceUnit(sheet, {
    carpetSqft: sheet.basis === "carpet" ? area : null,
    superSqft: sheet.basis === "super" ? area : null,
    floor,
  });
  if (!p) return null;
  const line = (label: string, v: bigint, strong = false) => (
    <div
      className={cn("flex justify-between gap-3 py-1", strong && "text-brand-900 font-semibold")}
    >
      <dt>{label}</dt>
      <dd className="tabular-nums">{formatINRFull(v)}</dd>
    </div>
  );
  return (
    <dl className="text-ink-soft text-[13px]">
      <div className="flex justify-between gap-3 py-1">
        <dt>
          {t("basic")}{" "}
          <span className="text-ink-muted">
            ({formatArea(p.areaSqft)} × {formatPerSqft(p.ratePaise)})
          </span>
        </dt>
        <dd className="tabular-nums">{formatINRFull(p.basicPaise)}</dd>
      </div>
      {p.floorRisePaise > 0n ? (
        <p className="text-ink-muted pb-1 text-[12px]">
          {t("floorRiseLine", { rise: formatINRFull(p.floorRisePaise) })}
        </p>
      ) : null}
      {p.charges.map((c, i) => (
        <div key={i} className="flex justify-between gap-3 py-1">
          <dt>{c.label}</dt>
          <dd className="tabular-nums">{formatINRFull(c.amountPaise)}</dd>
        </div>
      ))}
      <div className="border-line mt-1 border-t pt-1">
        {line(t("agreement"), p.agreementPaise, true)}
      </div>
      {line(t("gstLine", { rate: formatBps(sheet.gstBps) }), p.gstPaise)}
      {line(t("stampLine", { rate: formatBps(sheet.stampDutyBps) }), p.stampDutyPaise)}
      <div className="border-line mt-1 border-t pt-1">
        <div className="text-brand-900 flex justify-between gap-3 py-1 text-[15px] font-semibold">
          <dt>{t("total")}</dt>
          <dd className="tabular-nums">{formatINR(p.totalPaise)}</dd>
        </div>
      </div>
    </dl>
  );
}

export function PriceSheetDialog({
  open,
  onOpenChange,
  projectId,
  initial,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  projectId: string;
  initial: SheetDraft;
}) {
  const t = useTranslations("inventory.pricing");
  const { run, pending, error, fieldErr } = useRun();
  const [d, setD] = useState<SheetDraft>(initial);
  const preview = useMemo(() => draftSheet(d), [d]);
  const set = (k: keyof SheetDraft) => (e: { target: { value: string } }) =>
    setD({ ...d, [k]: e.target.value });
  const exampleFloor = Math.max(Number(d.floorRiseFrom || "1") + 4, 1);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={d.id ? t("edit") : t("add")} className={wide}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () =>
                savePriceSheetAction({
                  projectId,
                  sheetId: d.id ?? null,
                  name: d.name,
                  effectiveFrom: d.effectiveFrom,
                  basis: d.basis,
                  baseRate: d.baseRate,
                  floorRise: d.floorRise,
                  floorRiseFrom: d.floorRiseFrom,
                  charges: d.charges,
                  gst: d.gst,
                  stampDuty: d.stampDuty,
                }),
              () => onOpenChange(false),
            );
          }}
        >
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t("name")} htmlFor="ps-name" error={fieldErr("name")}>
              <Input
                id="ps-name"
                required
                maxLength={60}
                placeholder={t("namePlaceholder")}
                value={d.name}
                onChange={set("name")}
              />
            </Field>
            <Field label={t("effective")} htmlFor="ps-eff" error={fieldErr("effectiveFrom")}>
              <Input
                id="ps-eff"
                type="date"
                required
                value={d.effectiveFrom}
                onChange={set("effectiveFrom")}
              />
            </Field>
            <Field label={t("basis")} htmlFor="ps-basis">
              <Select
                id="ps-basis"
                value={d.basis}
                onChange={(e) => setD({ ...d, basis: e.target.value as "carpet" | "super" })}
              >
                <option value="carpet">{t("carpet")}</option>
                <option value="super">{t("super")}</option>
              </Select>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t("baseRate")} htmlFor="ps-base" error={fieldErr("baseRate")}>
              <Input
                id="ps-base"
                required
                inputMode="decimal"
                placeholder="6500"
                value={d.baseRate}
                onChange={set("baseRate")}
              />
            </Field>
            <Field label={t("floorRise")} htmlFor="ps-rise" error={fieldErr("floorRise")}>
              <Input
                id="ps-rise"
                inputMode="decimal"
                placeholder="25"
                value={d.floorRise}
                onChange={set("floorRise")}
              />
            </Field>
            <Field label={t("floorRiseFrom")} htmlFor="ps-from" error={fieldErr("floorRiseFrom")}>
              <Input
                id="ps-from"
                type="number"
                min={0}
                max={120}
                value={d.floorRiseFrom}
                onChange={set("floorRiseFrom")}
              />
            </Field>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-ink mb-1 text-[13px] font-medium">{t("charges")}</legend>
            {d.charges.map((c, i) => (
              <div key={i} className="grid grid-cols-[1fr_8rem_8rem_auto] items-end gap-2">
                <Field label={t("chargeLabel")} htmlFor={`ch-l-${i}`}>
                  <Input
                    id={`ch-l-${i}`}
                    maxLength={60}
                    value={c.label}
                    onChange={(e) => {
                      const next = [...d.charges];
                      next[i] = { ...c, label: e.target.value };
                      setD({ ...d, charges: next });
                    }}
                  />
                </Field>
                <Field label={t("chargeKind")} htmlFor={`ch-k-${i}`}>
                  <Select
                    id={`ch-k-${i}`}
                    value={c.kind}
                    onChange={(e) => {
                      const next = [...d.charges];
                      next[i] = { ...c, kind: e.target.value as "per_sqft" | "fixed" };
                      setD({ ...d, charges: next });
                    }}
                  >
                    <option value="per_sqft">{t("perSqft")}</option>
                    <option value="fixed">{t("fixed")}</option>
                  </Select>
                </Field>
                <Field label={t("amount")} htmlFor={`ch-a-${i}`}>
                  <Input
                    id={`ch-a-${i}`}
                    placeholder={c.kind === "fixed" ? "3 L" : "150"}
                    value={c.amount}
                    onChange={(e) => {
                      const next = [...d.charges];
                      next[i] = { ...c, amount: e.target.value };
                      setD({ ...d, charges: next });
                    }}
                  />
                </Field>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("removeCharge")}
                  onClick={() => setD({ ...d, charges: d.charges.filter((_, j) => j !== i) })}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={d.charges.length >= 12}
              onClick={() =>
                setD({ ...d, charges: [...d.charges, { label: "", kind: "per_sqft", amount: "" }] })
              }
            >
              <Plus aria-hidden /> {t("addCharge")}
            </Button>
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("gst")} htmlFor="ps-gst" error={fieldErr("gst")}>
              <Input id="ps-gst" inputMode="decimal" value={d.gst} onChange={set("gst")} />
            </Field>
            <Field label={t("stampDuty")} htmlFor="ps-stamp" error={fieldErr("stampDuty")}>
              <Input
                id="ps-stamp"
                inputMode="decimal"
                value={d.stampDuty}
                onChange={set("stampDuty")}
              />
            </Field>
          </div>
          {preview ? (
            <div className="glass-inset rounded-2xl p-4">
              <p className="text-ink mb-2 text-[13px] font-medium">
                {t("example", { area: "1,000", floor: exampleFloor })}
              </p>
              <PriceBreakdownList sheet={preview} area={1000} floor={exampleFloor} />
            </div>
          ) : null}
          <Button type="submit" className="w-full" loading={pending}>
            {t("save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---- Bulk upload ------------------------------------------------------------------------------------

export function UnitImportDialog({
  open,
  onOpenChange,
  projectId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  projectId: string;
}) {
  const t = useTranslations("inventory.import");
  const tp = useTranslations("inventory.plan");
  const te = useTranslations("errors");
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [res, setRes] = useState<UnitImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const send = (commit: boolean) =>
    file &&
    start(async () => {
      const r = await importUnitsAction({ projectId, file, commit });
      if (!r.ok) {
        setError(
          r.error.code === "validation" && r.error.message ? r.error.message : te(r.error.code),
        );
        setRes(null);
        return;
      }
      setError(null);
      setRes(r.data);
      if (r.data.committed) router.refresh();
    });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setFile(null);
          setRes(null);
          setError(null);
        }
        onOpenChange(o);
      }}
    >
      <DialogContent title={t("title")} description={t("intro")} className={wide}>
        <div className="space-y-4">
          {error ? <Alert tone="error">{error}</Alert> : null}
          <p className="text-ink-muted text-[12px]">{t("columns")}</p>
          <div className="flex flex-wrap items-end gap-3">
            <Field label={t("file")} htmlFor="unit-file">
              <Input
                id="unit-file"
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                data-testid="unit-import-input"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setRes(null);
                }}
              />
            </Field>
            <Button asChild variant="ghost">
              <a href="/api/inventory/units-template" download>
                <Download aria-hidden /> {tp("template")}
              </a>
            </Button>
          </div>
          {res?.committed ? (
            <Alert tone="success">
              {t("done")}: {t("created")} {res.created} · {t("updated")} {res.updated}
            </Alert>
          ) : res ? (
            <div
              className="glass-inset space-y-3 rounded-2xl p-4"
              data-testid="unit-import-preview"
            >
              <p className="text-ink-muted text-[12px]">{t("rows", { n: res.rows })}</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-ink-muted text-[12px]">{t("created")}</p>
                  <p className="text-kpi text-brand-900 font-semibold" data-testid="import-created">
                    {res.created}
                  </p>
                </div>
                <div>
                  <p className="text-ink-muted text-[12px]">{t("updated")}</p>
                  <p className="text-kpi text-brand-900 font-semibold">{res.updated}</p>
                </div>
              </div>
              {res.towersCreated.length ? (
                <p className="text-ink-soft text-[13px]">
                  {t("towers", { names: res.towersCreated.join(", ") })}
                </p>
              ) : null}
              {res.errors.length ? (
                <div>
                  <p className="mb-1 text-[13px] font-medium text-rose-700">{t("errors")}</p>
                  <ul className="max-h-48 space-y-1 overflow-y-auto text-[13px]">
                    {res.errors.map((e) => (
                      <li key={e.row} className="text-ink-soft">
                        <span className="text-ink font-medium">{t("row", { row: e.row })}</span> ·{" "}
                        {e.message}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={!file || pending}
              loading={pending && !res}
              onClick={() => send(false)}
            >
              <FileSpreadsheet aria-hidden /> {t("check")}
            </Button>
            {res && !res.committed && !res.errors.length ? (
              <Button type="button" loading={pending} onClick={() => send(true)}>
                {t("apply", { created: res.created, updated: res.updated })}
              </Button>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
