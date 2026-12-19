import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/crm/blocks";
import { PlatformFirms } from "@/components/platform/firms";
import { load } from "@/server/ops/page";
import { platformFirms } from "@/server/queries/platform";

export const dynamic = "force-dynamic";
export const metadata = { title: "Platform" };

/** Homediza staff only: every firm's plan. Anyone else gets a plain not-found page. */
export default async function PlatformPage() {
  const rows = await load(() => platformFirms.run({}));
  const t = await getTranslations("platform");
  return (
    <main className="app-backdrop min-h-dvh">
      <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <PageHeader eyebrow="HomedizaCRM" title={t("title")} description={t("body")} />
        <PlatformFirms rows={rows} />
      </div>
    </main>
  );
}
