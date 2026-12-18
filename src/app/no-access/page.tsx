import { ShieldOff } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/crm/blocks";
import { Button } from "@/components/ui/button";

export default async function NoAccess() {
  const t = await getTranslations("noAccess");
  return (
    <main className="app-backdrop flex min-h-dvh items-center justify-center p-6">
      <EmptyState
        icon={ShieldOff}
        title={t("title")}
        body={t("body")}
        action={
          <Button asChild>
            <Link href="/today">{t("home")}</Link>
          </Button>
        }
      />
    </main>
  );
}
