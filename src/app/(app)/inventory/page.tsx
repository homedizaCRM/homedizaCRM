import { Building2, Megaphone } from "lucide-react";
import { ResaleBoard } from "@/components/inventory/resale";
import { resaleBoardQuery } from "@/server/queries/resale";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EmptyState, PageHeader } from "@/components/crm/blocks";
import { PriceText } from "@/components/crm/price";
import { ProjectCard } from "@/components/crm/project-card";
import { StatusChip } from "@/components/crm/status-chip";
import { AddProjectButton, DeveloperTable, UnitBrowser } from "@/components/inventory/lists";
import { LeaseList } from "@/components/inventory/leases";
import { MandateList } from "@/components/inventory/mandates";
import { OwnerList } from "@/components/inventory/owners";
import { PortalsView } from "@/components/inventory/portals";
import { PartnerLinkList } from "@/components/inventory/sharing";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can as allowed, canSeeOwners } from "@/server/policy";
import { developerList, projectList, unitList } from "@/server/queries/inventory";
import { LEASE_VIEWS, leaseList } from "@/server/queries/leases";
import { MANDATE_VIEWS, mandateList } from "@/server/queries/mandates";
import { ownerList } from "@/server/queries/owners";
import { portalOverview } from "@/server/queries/portal-listings";
import { partnerLinkList } from "@/server/queries/sharing";
import { cn } from "@/lib/cn";
import { formatBhk, formatDate } from "@/lib/format";
import { UNIT_STATUSES } from "@/lib/inventory-options";
import { isUuid } from "@/lib/uuid";

export const metadata = { title: "Inventory" };

const TABS = [
  "projects",
  "units",
  "owners",
  "leases",
  "resale",
  "mandates",
  "partners",
  "portals",
  "developers",
] as const;
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function InventoryPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const ctx = await load(() => getTenantContext());
  const gate: Partial<Record<(typeof TABS)[number], boolean>> = {
    owners: canSeeOwners(ctx),
    leases: canSeeOwners(ctx),
    resale: canSeeOwners(ctx),
    mandates: allowed(ctx, "mandate.read"),
    partners: allowed(ctx, "inventory.hold"),
  };
  const shown = TABS.filter((k) => gate[k] ?? true);
  const tab = shown.find((x) => x === sp.tab) ?? "projects";
  const t = await getTranslations("inventory");
  const tabs = (
    <nav
      aria-label={t("title")}
      className="glass-inset mb-5 inline-flex max-w-full overflow-x-auto rounded-full p-1"
    >
      {shown.map((k) => (
        <Link
          key={k}
          href={k === "projects" ? "/inventory" : `/inventory?tab=${k}`}
          aria-current={k === tab ? "page" : undefined}
          className={cn(
            "focus-visible:ring-brand-600 inline-flex h-9 min-w-20 shrink-0 items-center justify-center rounded-full px-4 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
            k === tab ? "bg-brand-900 text-white shadow" : "text-ink-soft hover:text-brand-900",
          )}
        >
          {t(`tabs.${k}`)}
        </Link>
      ))}
    </nav>
  );

  if (tab === "units") {
    const status = UNIT_STATUSES.find((s) => s === sp.status);
    const kind = (["primary", "resale", "rental"] as const).find((k) => k === sp.kind) ?? "all";
    const bhk = /^[1-9]$/.test(one(sp.bhk)) ? Number(one(sp.bhk)) : undefined;
    const projectId = isUuid(one(sp.projectId)) ? one(sp.projectId) : undefined;
    const q = one(sp.q).slice(0, 60);
    const page = /^\d{1,3}$/.test(one(sp.page)) ? Math.max(1, Number(one(sp.page))) : 1;
    const data = await load(() =>
      unitList.run({
        kind,
        page,
        ...(status ? { status } : {}),
        ...(bhk ? { bhk } : {}),
        ...(projectId ? { projectId } : {}),
        ...(q ? { q } : {}),
      }),
    );
    return (
      <>
        <PageHeader eyebrow={t("tabs.units")} title={t("title")} description={t("subtitle")} />
        {tabs}
        <UnitBrowser
          data={data}
          filters={{
            kind,
            status: status ?? "",
            bhk: bhk ? String(bhk) : "",
            projectId: projectId ?? "",
            q,
          }}
        />
      </>
    );
  }

  if (tab === "portals") {
    const data = await load(() => portalOverview.run({}));
    return (
      <>
        <PageHeader
          eyebrow={t("tabs.portals")}
          title={t("title")}
          description={t("portalsSubtitle")}
        />
        {tabs}
        <PortalsView d={data} />
      </>
    );
  }

  if (tab === "leases") {
    const view = LEASE_VIEWS.find((v) => v === sp.view) ?? "active";
    const data = await load(() => leaseList.run({ view }));
    const tz = await getTranslations("leases");
    return (
      <>
        <PageHeader eyebrow={t("tabs.leases")} title={t("title")} description={tz("subtitle")} />
        {tabs}
        <LeaseList d={data} />
      </>
    );
  }

  if (tab === "resale") {
    const data = await load(() => resaleBoardQuery.run({}));
    const tr = await getTranslations("resale");
    return (
      <>
        <PageHeader eyebrow={t("tabs.resale")} title={t("title")} description={tr("subtitle")} />
        {tabs}
        <ResaleBoard d={data} />
      </>
    );
  }

  if (tab === "mandates") {
    const view = MANDATE_VIEWS.find((v) => v === sp.view) ?? "active";
    const data = await load(() => mandateList.run({ view }));
    const tm = await getTranslations("mandates");
    return (
      <>
        <PageHeader eyebrow={t("tabs.mandates")} title={t("title")} description={tm("subtitle")} />
        {tabs}
        <MandateList d={data} />
      </>
    );
  }

  if (tab === "partners") {
    const rows = await load(() => partnerLinkList.run({}));
    const ts = await getTranslations("sharing");
    return (
      <>
        <PageHeader
          eyebrow={t("tabs.partners")}
          title={t("title")}
          description={ts("partners.subtitle")}
        />
        {tabs}
        <PartnerLinkList rows={rows} canAdd={allowed(ctx, "inventory.share")} />
      </>
    );
  }

  if (tab === "owners") {
    const q = one(sp.q).slice(0, 60);
    const page = /^\d{1,3}$/.test(one(sp.page)) ? Math.max(1, Number(one(sp.page))) : 1;
    const data = await load(() => ownerList.run({ page, ...(q ? { q } : {}) }));
    const to = await getTranslations("owners");
    return (
      <>
        <PageHeader eyebrow={t("tabs.owners")} title={t("title")} description={to("subtitle")} />
        {tabs}
        <OwnerList
          items={data.items}
          q={q}
          canManage={data.can.manage}
          hasMore={data.hasMore}
          page={data.page}
        />
      </>
    );
  }

  if (tab === "developers") {
    const data = await load(() => developerList.run({}));
    return (
      <>
        <PageHeader eyebrow={t("tabs.developers")} title={t("title")} description={t("subtitle")} />
        {tabs}
        <DeveloperTable data={data} />
      </>
    );
  }

  const archived = sp.archived === "1";
  const { projects, can } = await load(() => projectList.run({ archived }));
  const developers = can.manage ? (await load(() => developerList.run({}))).developers : [];
  return (
    <>
      <PageHeader
        eyebrow={t("projects")}
        title={t("title")}
        description={t("subtitle")}
        actions={can.manage ? <AddProjectButton developers={developers} /> : undefined}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        {tabs}
        <div className="mb-5 flex flex-wrap items-center gap-4">
          {/* M37 */}
          <Link
            href="/inventory/price-news"
            className="text-brand-700 hover:text-brand-900 inline-flex h-10 items-center gap-1.5 text-[13px] font-medium underline-offset-2 hover:underline"
            data-testid="price-news-link"
          >
            <Megaphone className="size-4" aria-hidden /> {t("priceNewsLink")}
          </Link>
          <Link
            href={archived ? "/inventory" : "/inventory?archived=1"}
            className="text-ink-soft hover:text-brand-900 inline-flex h-10 items-center text-[13px] underline-offset-2 hover:underline"
          >
            {archived ? t("showActive") : t("showArchived")}
          </Link>
        </div>
      </div>
      {projects.length === 0 ? (
        <EmptyState icon={Building2} title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <>
          {/* Desktop: clean table, no blur */}
          <div className="hidden md:block">
            <Table>
              <THead>
                <tr>
                  <TH>{t("projects")}</TH>
                  <TH>{t("locality")}</TH>
                  <TH>{t("configuration")}</TH>
                  <TH>{t("price")}</TH>
                  <TH>{t("tabs.units")}</TH>
                  <TH>{t("possession")}</TH>
                  <TH>{t("rera")}</TH>
                </tr>
              </THead>
              <TBody>
                {projects.map((p) => (
                  <TR key={p.id}>
                    <TD>
                      <Link
                        href={`/inventory/projects/${p.id}`}
                        className="tap-area text-brand-900 font-medium hover:underline"
                      >
                        {p.name}
                      </Link>
                      <div className="text-ink-muted text-[12px]">{p.developerName}</div>
                    </TD>
                    <TD>{p.locality}</TD>
                    <TD>{formatBhk(p.bhkOptions)}</TD>
                    <TD className="whitespace-nowrap">
                      <PriceText min={p.minPricePaise} max={p.maxPricePaise} size="sm" />
                    </TD>
                    <TD className="text-[13px]">
                      {p.units.total ? (
                        t("unitsAvailable", { available: p.units.available, total: p.units.total })
                      ) : (
                        <span className="text-ink-muted">{t("noUnits")}</span>
                      )}
                    </TD>
                    <TD>
                      <StatusChip status={p.status}>{t(`status.${p.status}`)}</StatusChip>
                      {p.possessionDate ? (
                        <div className="text-ink-muted mt-1 text-[12px]">
                          {formatDate(p.possessionDate)}
                        </div>
                      ) : null}
                    </TD>
                    <TD className="text-ink-soft font-mono text-[12px]">{p.reraNumber}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
          {/* Mobile: cards */}
          <div className="grid gap-4 md:hidden">
            {projects.map((p) => (
              <ProjectCard
                key={p.id}
                p={p}
                href={`/inventory/projects/${p.id}`}
                note={
                  p.units.total
                    ? t("unitsAvailable", { available: p.units.available, total: p.units.total })
                    : undefined
                }
              />
            ))}
          </div>
        </>
      )}
    </>
  );
}
