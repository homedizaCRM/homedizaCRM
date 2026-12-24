"use client";
import { Building, Pencil, Plus, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { StatusChip } from "@/components/crm/status-chip";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { DeveloperListData, UnitListData } from "@/server/queries/inventory";
import { formatArea, formatINR, formatRent } from "@/lib/format";
import { UNIT_STATUSES } from "@/lib/inventory-options";
import { DeveloperDialog, emptyUnit, ProjectDialog, UnitDialog, type Option } from "./dialogs";
import { UnitSheet } from "./stacking-plan";

export function AddProjectButton({ developers }: { developers: Option[] }) {
  const t = useTranslations("inventory");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus aria-hidden /> {t("addProject")}
      </Button>
      {open ? (
        <ProjectDialog
          open
          onOpenChange={setOpen}
          developers={developers}
          onSaved={(id) => router.push(`/inventory/projects/${id}`)}
        />
      ) : null}
    </>
  );
}

type Filters = { kind: string; status: string; bhk: string; projectId: string; q: string };

/** Sale price, or monthly rent for a rental. */
const listingPrice = (u: {
  listingKind: string;
  pricePaise: bigint | null;
  rentPaise: bigint | null;
}) =>
  u.listingKind === "rental"
    ? u.rentPaise !== null
      ? formatRent(u.rentPaise)
      : "—"
    : u.pricePaise !== null
      ? formatINR(u.pricePaise)
      : "—";

export function UnitBrowser({ data, filters }: { data: UnitListData; filters: Filters }) {
  const t = useTranslations("inventory");
  const tu = useTranslations("inventory.units");
  const router = useRouter();
  const [q, setQ] = useState(filters.q);
  const [open, setOpen] = useState<UnitListData["units"][number] | null>(null);
  const [adding, setAdding] = useState(false);
  const go = (next: Partial<Filters> & { page?: number }) => {
    const merged = { ...filters, ...next };
    const sp = new URLSearchParams({ tab: "units" });
    for (const [k, v] of Object.entries(merged)) if (v && v !== "all") sp.set(k, String(v));
    router.push(`/inventory?${sp.toString()}`);
  };
  const where = (u: UnitListData["units"][number]) =>
    u.projectName
      ? `${u.projectName}${u.towerName ? ` · ${u.towerName}` : ""}`
      : [u.society, u.locality].filter(Boolean).join(", ") || "—";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <form
          className="relative min-w-56 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            go({ q, page: 1 });
          }}
        >
          <Search
            className="text-ink-muted pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            aria-label={tu("search")}
            placeholder={tu("search")}
            className="pl-9"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </form>
        <Select
          className="sm:w-auto sm:min-w-40"
          aria-label={t("unit.kind")}
          value={filters.kind}
          onChange={(e) => go({ kind: e.target.value })}
        >
          <option value="all">{tu("anyKind")}</option>
          <option value="primary">{t("listing.primary")}</option>
          <option value="resale">{t("listing.resale")}</option>
          <option value="rental">{t("listing.rental")}</option>
        </Select>
        <Select
          className="sm:w-auto sm:min-w-40"
          aria-label={tu("status")}
          value={filters.status}
          onChange={(e) => go({ status: e.target.value })}
        >
          <option value="">{tu("anyStatus")}</option>
          {UNIT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`unitStatus.${s}`)}
            </option>
          ))}
        </Select>
        <Select
          className="sm:w-auto sm:min-w-40"
          aria-label={t("unit.bhk")}
          value={filters.bhk}
          onChange={(e) => go({ bhk: e.target.value })}
        >
          <option value="">{tu("anyBhk")}</option>
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {n} BHK
            </option>
          ))}
        </Select>
        <Select
          className="sm:w-auto sm:min-w-40"
          aria-label={t("unit.project")}
          value={filters.projectId}
          onChange={(e) => go({ projectId: e.target.value })}
        >
          <option value="">{tu("anyProject")}</option>
          {data.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        {data.can.manage ? (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            <Plus aria-hidden /> {t("unit.addResale")}
          </Button>
        ) : null}
      </div>

      {!data.units.length ? (
        <p className="text-ink-muted glass-inset rounded-2xl p-5 text-[14px]">{tu("empty")}</p>
      ) : (
        <>
          <div className="hidden md:block">
            <Table>
              <THead>
                <tr>
                  <TH>{tu("unit")}</TH>
                  <TH>{tu("where")}</TH>
                  <TH>{tu("config")}</TH>
                  <TH>{tu("area")}</TH>
                  <TH>{tu("price")}</TH>
                  <TH>{tu("status")}</TH>
                </tr>
              </THead>
              <TBody>
                {data.units.map((u) => (
                  <TR key={u.id}>
                    <TD>
                      <button
                        type="button"
                        onClick={() => setOpen(u)}
                        className="text-brand-900 focus-visible:ring-brand-600 rounded font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
                      >
                        {u.unitNumber}
                      </button>
                      <div className="text-ink-muted text-[12px]">
                        {t(`listing.${u.listingKind}`)}
                      </div>
                    </TD>
                    <TD>
                      {u.projectId ? (
                        <Link
                          href={`/inventory/projects/${u.projectId}`}
                          className="tap-area hover:text-brand-700 hover:underline"
                        >
                          {where(u)}
                        </Link>
                      ) : (
                        where(u)
                      )}
                    </TD>
                    <TD>
                      {u.bhk ? `${u.bhk} BHK` : "—"}
                      {u.floor !== null ? (
                        <span className="text-ink-muted">
                          {" "}
                          · {t("towers.floor", { n: u.floor })}
                        </span>
                      ) : null}
                    </TD>
                    <TD>{u.carpetSqft ? formatArea(u.carpetSqft) : "—"}</TD>
                    <TD className="text-price font-semibold whitespace-nowrap">
                      {listingPrice(u)}
                    </TD>
                    <TD>
                      <StatusChip
                        tone={u.status === "blocked" ? "neutral" : undefined}
                        status={u.status}
                      >
                        {t(`unitStatus.${u.status}`)}
                      </StatusChip>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          <ul className="grid gap-3 md:hidden">
            {data.units.map((u) => (
              <li key={u.id}>
                <button
                  type="button"
                  onClick={() => setOpen(u)}
                  className="glass-shine focus-visible:ring-brand-600 w-full rounded-[var(--radius-card)] p-4 text-left focus-visible:ring-2 focus-visible:outline-none"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-ink font-semibold">{u.unitNumber}</span>
                    <StatusChip
                      tone={u.status === "blocked" ? "neutral" : undefined}
                      status={u.status}
                    >
                      {t(`unitStatus.${u.status}`)}
                    </StatusChip>
                  </span>
                  <span className="text-ink-muted block text-[13px]">{where(u)}</span>
                  <span className="mt-1 flex items-center justify-between text-[13px]">
                    <span>
                      {u.bhk ? `${u.bhk} BHK` : ""}
                      {u.carpetSqft ? ` · ${formatArea(u.carpetSqft)}` : ""}
                    </span>
                    <span className="text-price font-semibold">{listingPrice(u)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className="flex justify-between">
            {data.page > 1 ? (
              <Button variant="ghost" onClick={() => go({ page: data.page - 1 })}>
                {tu("prev")}
              </Button>
            ) : (
              <span />
            )}
            {data.hasMore ? (
              <Button variant="secondary" onClick={() => go({ page: data.page + 1 })}>
                {tu("more")}
              </Button>
            ) : null}
          </div>
        </>
      )}
      {open ? (
        <UnitSheet
          key={open.id}
          u={data.units.find((x) => x.id === open.id) ?? open}
          d={{
            can: data.can,
            towers: [],
            project: {
              id: open.projectId ?? "",
              name: open.projectName ?? open.society ?? open.locality ?? "",
            },
            projects: data.projects,
          }}
          sheet={null}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {adding ? (
        <UnitDialog
          open
          onOpenChange={setAdding}
          projects={data.projects}
          initial={emptyUnit({ listingKind: "resale" })}
        />
      ) : null}
    </div>
  );
}

export function DeveloperTable({ data }: { data: DeveloperListData }) {
  const t = useTranslations("inventory.developers");
  const [dialog, setDialog] = useState<{
    id?: string;
    name: string;
    gstin: string;
    website: string;
  } | null>(null);
  return (
    <div className="space-y-4">
      {data.can.manage ? (
        <Button variant="secondary" onClick={() => setDialog({ name: "", gstin: "", website: "" })}>
          <Plus aria-hidden /> {t("add")}
        </Button>
      ) : null}
      {!data.developers.length ? (
        <p className="text-ink-muted glass-inset rounded-2xl p-5 text-[14px]">{t("empty")}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.developers.map((dv) => (
            <li key={dv.id} className="glass-shine lift rounded-[var(--radius-card)] p-5">
              <div className="flex items-start justify-between gap-2">
                <span className="bg-brand-50 text-brand-700 inline-flex size-10 items-center justify-center rounded-full">
                  <Building className="size-5" aria-hidden />
                </span>
                {data.can.manage ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`${t("edit")} ${dv.name}`}
                    onClick={() =>
                      setDialog({
                        id: dv.id,
                        name: dv.name,
                        gstin: dv.gstin ?? "",
                        website: dv.website ?? "",
                      })
                    }
                  >
                    <Pencil aria-hidden />
                  </Button>
                ) : null}
              </div>
              <p className="text-brand-900 mt-3 text-[17px] font-semibold">{dv.name}</p>
              <p className="text-ink-muted text-[13px]">{t("projects", { n: dv.projects })}</p>
              {dv.gstin ? (
                <p className="text-ink-soft mt-1 font-mono text-[12px]">{dv.gstin}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {dialog ? (
        <DeveloperDialog open onOpenChange={(o) => !o && setDialog(null)} initial={dialog} />
      ) : null}
    </div>
  );
}
