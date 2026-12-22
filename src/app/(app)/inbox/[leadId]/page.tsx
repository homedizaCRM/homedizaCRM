import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { ChatView, InboxList } from "@/components/inbox/inbox";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { fakeAllowed } from "@/server/integrations/whatsapp";
import { getTenantContext } from "@/server/context";
import { load } from "@/server/ops/page";
import { can } from "@/server/policy";
import { chatQuery, inboxListQuery } from "@/server/queries/wa-inbox";
import { isUuid } from "@/lib/uuid";
import { pickFilter } from "@/lib/whatsapp-inbox";

export const metadata = { title: "Chat" };

export default async function ChatPage({
  params,
  searchParams,
}: {
  params: Promise<{ leadId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ leadId }, sp] = await Promise.all([params, searchParams]);
  if (!isUuid(leadId)) notFound();
  const filter = pickFilter(sp.filter);
  const q = typeof sp.q === "string" ? sp.q.slice(0, 60) : null;
  const [chat, list, ctx, t] = await Promise.all([
    load(() => chatQuery.run({ leadId })),
    load(() => inboxListQuery.run({ filter, q })),
    load(() => getTenantContext()),
    getTranslations("inbox"),
  ]);
  return (
    <>
      <div className="hidden lg:block">
        <PageHeader title={t("title")} description={t("subtitle")} />
      </div>
      <AutoRefresh />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="hidden min-w-0 lg:block">
          <InboxList
            d={list}
            activeLeadId={leadId}
            canSimulate={can(ctx, "lead.create") && fakeAllowed()}
          />
        </div>
        <ChatView d={chat} backHref={`/inbox?filter=${filter}`} />
      </div>
    </>
  );
}
