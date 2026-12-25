import { Copy, Download, HeartHandshake, Plus, RotateCcw, Upload } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { LeadList } from "@/components/leads/lead-list";
import { QuickAddLead } from "@/components/leads/quick-add";
import { Button } from "@/components/ui/button";
import { load } from "@/server/ops/page";
import { listLeads } from "@/server/queries/leads";
import { duplicateCountQuery } from "@/server/queries/duplicates";
import { winbackCountQuery } from "@/server/queries/winback";
import { getTenantContext } from "@/server/context";
import { can } from "@/server/policy";
import { isUuid } from "@/lib/uuid";

export const metadata = { title: "Leads" };

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

export default async function Page({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const filters = {
    q: one(sp.q),
    stageId: one(sp.stageId),
    ownerId: one(sp.ownerId),
    source: one(sp.source),
    tag: one(sp.tag),
    view: one(sp.view),
    idle: one(sp.idle),
    followup: one(sp.followup),
    band: one(sp.band),
    sort: one(sp.sort),
    list: one(sp.list),
    page: one(sp.page),
  };
  const ctx = await load(() => getTenantContext());
  // The list and the two banner counts at once, each on its own connection.
  const [data, t, tr, dupes, winback] = await Promise.all([
    // Bad filter values (hand-edited URLs) fall back to the default list instead of an error page.
    load(() =>
      listLeads
        .run(filters as Parameters<typeof listLeads.run>[0])
        .catch((e: unknown) =>
          ["validation", "not_found"].includes((e as { code?: string }).code ?? "")
            ? listLeads.run({})
            : Promise.reject(e),
        ),
    ),
    getTranslations("leads"),
    getTranslations("referrals"),
    can(ctx, "lead.merge")
      ? load(() => duplicateCountQuery.run({})).then((r) => r.n)
      : Promise.resolve(0),
    can(ctx, "lead.update")
      ? load(() => winbackCountQuery.run({})).then((r) => r.n)
      : Promise.resolve(0),
  ]);
  const exportQuery = new URLSearchParams();
  const view = filters.view === "waiting" ? "open" : filters.view;
  if (view && ["open", "won", "lost", "all"].includes(view)) exportQuery.set("view", view);
  for (const k of ["stageId", "ownerId", "source"] as const) {
    const v = filters[k];
    if (v && (k === "source" || isUuid(v))) exportQuery.set(k, v);
  }
  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          <>
            <Button asChild variant="secondary">
              <Link href="/leads/referrals" data-testid="leads-referrals">
                <HeartHandshake aria-hidden /> {tr("leadsLink")}
              </Link>
            </Button>
            {winback ? (
              <Button asChild variant="secondary">
                <Link href="/leads/win-back" data-testid="leads-winback">
                  <RotateCcw aria-hidden /> {t("winbackButton", { n: winback })}
                </Link>
              </Button>
            ) : null}
            {dupes ? (
              <Button asChild variant="secondary">
                <Link href="/leads/duplicates" data-testid="leads-duplicates">
                  <Copy aria-hidden /> {t("duplicatesButton", { n: dupes })}
                </Link>
              </Button>
            ) : null}
            {data.can.export ? (
              <Button asChild variant="secondary" title={t("export.hint")}>
                <a href={`/api/leads/export?${exportQuery.toString()}`} download>
                  <Download aria-hidden /> {t("export.button")}
                </a>
              </Button>
            ) : null}
            {data.can.import ? (
              <Button asChild variant="secondary">
                <Link href="/leads/import">
                  <Upload aria-hidden /> {t("import")}
                </Link>
              </Button>
            ) : null}
            {data.can.create && !data.can.partner ? <QuickAddLead /> : null}
            {data.can.create ? (
              <Button asChild>
                <Link href="/leads/new">
                  <Plus aria-hidden /> {data.can.partner ? t("register") : t("new")}
                </Link>
              </Button>
            ) : null}
          </>
        }
      />
      <LeadList
        items={data.items}
        total={data.total}
        page={data.page}
        pageSize={data.pageSize}
        stages={data.stages}
        members={data.members}
        can={data.can}
        filters={filters}
        lists={data.lists}
        canShareLists={data.canShareLists}
      />
    </>
  );
}
