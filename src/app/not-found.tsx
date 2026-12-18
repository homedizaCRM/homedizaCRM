import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";

export default async function NotFound() {
  const t = await getTranslations("notFound");
  return (
    <main className="bg-ivory flex min-h-dvh items-center justify-center p-6">
      <div className="glass-shine w-full max-w-md rounded-[22px] p-8 text-center">
        <p className="text-brand-600 text-[13px] font-medium">404</p>
        <h1 className="text-brand-900 mt-2 text-xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-ink-soft mt-2 text-[15px]">{t("body")}</p>
        <Button asChild size="lg" className="mt-6">
          <Link href="/today">{t("home")}</Link>
        </Button>
      </div>
    </main>
  );
}
