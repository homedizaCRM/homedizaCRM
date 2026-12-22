import { MessageCircle } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { InboxList } from "@/components/inbox/inbox";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { Card } from "@/components/ui/card";
import { fakeAllowed } from "@/server/integrations/whatsapp";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can } from "@/server/policy";
import { inboxListQuery } from "@/server/queries/wa-inbox";
import { pickFilter } from "@/lib/whatsapp-inbox";

export const metadata = { title: "Inbox" };

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 60) : null;
  const [d, ctx, t] = await Promise.all([
    load(() => inboxListQuery.run({ filter: pickFilter(sp.filter), q })),
    load(() => getTenantContext()),
    getTranslations("inbox"),
  ]);
  return (
    <>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <AutoRefresh />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <InboxList d={d} canSimulate={can(ctx, "lead.create") && fakeAllowed()} />
        <Card
          surface="solid"
          className="text-ink-muted hidden min-h-96 flex-col items-center justify-center gap-3 p-8 text-center lg:flex"
        >
          <MessageCircle className="text-brand-500 size-10" aria-hidden />
          <p className="max-w-sm text-[14px]">{t("pick")}</p>
        </Card>
      </div>
    </>
  );
}
