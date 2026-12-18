import { ArrowLeft, CalendarClock, MapPin, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PriceText } from "@/components/crm/price";
import { StatusChip } from "@/components/crm/status-chip";
import { Card, CardBody } from "@/components/ui/card";
import { load } from "@/server/ops/page";
import { getProject } from "@/server/queries/firm";
import { formatBhk, formatDate } from "@/lib/format";
import { isUuid } from "@/lib/uuid";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const p = await load(() => getProject.run({ id }));
  const t = await getTranslations("inventory");
  const tc = await getTranslations("common");
  return (
    <div className="space-y-6">
      <Link
        href="/inventory"
        className="text-ink-soft hover:text-brand-900 inline-flex h-10 items-center gap-1.5 text-[14px]"
      >
        <ArrowLeft className="size-4" aria-hidden /> {tc("back")}
      </Link>
      <section className="glass-green rounded-[var(--radius-card)] p-6 text-white sm:p-8">
        <StatusChip status={p.status}>{t(`status.${p.status}`)}</StatusChip>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-white sm:text-[30px]">
          {p.name}
        </h1>
        <p className="mt-1 flex items-center gap-1.5 text-[14px] text-white/75">
          <MapPin className="text-mint size-4" aria-hidden /> {p.locality}, {p.city}
          {p.developerName ? <> · {t("by", { developer: p.developerName })}</> : null}
        </p>
      </section>
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardBody>
            <p className="text-ink-muted text-[13px]">{t("price")}</p>
            <PriceText min={p.minPricePaise} max={p.maxPricePaise} size="lg" />
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <p className="text-ink-muted text-[13px]">{t("configuration")}</p>
            <p className="text-kpi text-brand-900 font-semibold">{formatBhk(p.bhkOptions)}</p>
            <p className="text-ink-muted text-[12px]">{t(`propertyType.${p.propertyType}`)}</p>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <p className="text-ink-muted flex items-center gap-1 text-[13px]">
              <CalendarClock className="size-3.5" aria-hidden />
              {t("possession")}
            </p>
            <p className="text-kpi text-brand-900 font-semibold">
              {p.possessionDate ? formatDate(p.possessionDate) : "—"}
            </p>
          </CardBody>
        </Card>
      </div>
      {p.reraNumber ? (
        <p className="text-ink-soft flex items-center gap-2 text-[13px]">
          <ShieldCheck className="text-brand-600 size-4" aria-hidden /> {t("rera")}:{" "}
          <span className="font-mono">{p.reraNumber}</span>
        </p>
      ) : null}
      <p className="text-ink-muted text-[13px]">{t("unitsComing")}</p>
    </div>
  );
}
