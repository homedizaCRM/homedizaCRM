import { Building2 } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EmptyState, PageHeader } from "@/components/crm/blocks";
import { PriceText } from "@/components/crm/price";
import { ProjectCard } from "@/components/crm/project-card";
import { StatusChip } from "@/components/crm/status-chip";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { load } from "@/server/ops/page";
import { listProjects } from "@/server/queries/firm";
import { formatBhk, formatDate } from "@/lib/format";

export const metadata = { title: "Inventory" };

export default async function InventoryPage() {
  const projects = await load(() => listProjects.run({}));
  const t = await getTranslations("inventory");
  return (
    <>
      <PageHeader eyebrow={t("projects")} title={t("title")} description={t("subtitle")} />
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
                        className="text-brand-900 font-medium hover:underline"
                      >
                        {p.name}
                      </Link>
                      <div className="text-ink-muted text-[12px]">{p.developerName}</div>
                    </TD>
                    <TD>{p.locality}</TD>
                    <TD>{formatBhk(p.bhkOptions)}</TD>
                    <TD>
                      <PriceText min={p.minPricePaise} max={p.maxPricePaise} size="sm" />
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
              <ProjectCard key={p.id} p={p} href={`/inventory/projects/${p.id}`} />
            ))}
          </div>
        </>
      )}
    </>
  );
}
