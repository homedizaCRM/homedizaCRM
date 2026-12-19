import { Building2 } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { EnquiryForm } from "@/components/public/enquiry-form";
import { getPublicForm } from "@/server/queries/inbound";

export const dynamic = "force-dynamic";
export const metadata = { title: "Enquiry", robots: { index: false, follow: false } };

export default async function EnquiryPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ sent?: string }>;
}) {
  const { token } = await params;
  const { sent } = await searchParams;
  const t = await getTranslations("publicForm");
  const r = await getPublicForm.run({ token }).catch(() => null);
  const data = r ?? null;
  return (
    <div className="app-backdrop min-h-dvh">
      <header className="glass-dark relative overflow-hidden px-4 pt-10 pb-28 text-white sm:px-8">
        <div
          aria-hidden
          className="bg-mint/15 pointer-events-none absolute -right-24 -bottom-24 size-96 rounded-full blur-3xl"
        />
        <div className="mx-auto max-w-xl">
          <p className="text-mint flex items-center gap-2 text-[13px] font-medium tracking-widest uppercase">
            <Building2 className="size-4" aria-hidden /> {data?.firmName}
          </p>
          <h1 className="mt-3 text-[30px] leading-tight font-semibold tracking-tight text-white">
            {data?.form.title ?? t("notFound")}
          </h1>
          {data?.projectName ? (
            <p className="text-mint/90 mt-1 text-[15px]">{data.projectName}</p>
          ) : null}
          {data?.form.intro ? (
            <p className="mt-2 text-[15px] text-white/75">{data.form.intro}</p>
          ) : null}
        </div>
      </header>
      <main className="mx-auto -mt-16 max-w-xl px-4 pb-12 sm:px-8">
        {data ? (
          <EnquiryForm
            token={token}
            firm={data.firmName}
            form={data.form}
            initiallySent={sent === "1"}
          />
        ) : (
          <div className="glass-shine rounded-[var(--radius-card)] p-6 text-[15px]">
            {t("notFound")}
          </div>
        )}
        <p className="text-ink-muted mt-6 text-center text-[12px]">{t("poweredBy")}</p>
      </main>
    </div>
  );
}
