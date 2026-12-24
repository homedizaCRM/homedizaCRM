import {
  ArrowLeft,
  CalendarCheck2,
  CheckCheck,
  Handshake,
  Send,
  UserMinus,
  Users,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import {
  CampaignEditor,
  CampaignStatusChip,
  ChannelLabel,
  StopCampaignButton,
} from "@/components/campaigns/campaigns";
import { KpiCard, PageHeader } from "@/components/crm/blocks";
import { StatusChip, type ChipTone } from "@/components/crm/status-chip";
import { Card, CardBody } from "@/components/ui/card";
import { Alert } from "@/components/ui/misc";
import { load } from "@/server/ops/page";
import { campaignDetailQuery, campaignsPageQuery } from "@/server/queries/campaigns";
import { formatDate, istDateKey } from "@/lib/format";
import { isUuid } from "@/lib/uuid";

export const metadata = { title: "Campaign" };

const PERSON_TONE: Record<string, ChipTone> = {
  queued: "neutral",
  sent: "sky",
  delivered: "emerald",
  read: "emerald",
  skipped: "amber",
  failed: "rose",
};

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const d = await load(() => campaignDetailQuery.run({ campaignId: id }));
  const t = await getTranslations("campaigns");
  const c = d.campaign;
  const back = (
    <Link
      href="/campaigns"
      className="text-ink-soft hover:text-brand-900 focus-visible:ring-brand-600 mb-3 inline-flex min-h-10 items-center gap-1 rounded-lg text-[13px] font-medium focus-visible:ring-2 focus-visible:outline-none"
    >
      <ArrowLeft className="size-4" aria-hidden /> {t("report.back")}
    </Link>
  );

  if (c.status === "draft" && d.canEdit) {
    const options = await load(() => campaignsPageQuery.run({}));
    return (
      <>
        {back}
        <PageHeader title={t("editor.titleEdit")} />
        <CampaignEditor
          options={options}
          today={istDateKey(new Date())}
          initial={{
            id: c.id,
            name: c.name,
            channel: c.channel,
            audience: c.audience,
            templateId: c.templateId,
            templateCustom: c.templateCustom,
            emailSubject: c.emailSubject,
            emailBody: c.emailBody,
          }}
        />
      </>
    );
  }

  const n = d.counts;
  const wa = c.channel === "whatsapp";
  return (
    <>
      {back}
      <PageHeader
        title={c.name}
        actions={
          d.canEdit && (c.status === "scheduled" || c.status === "sending") ? (
            <StopCampaignButton id={c.id} />
          ) : undefined
        }
      />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <CampaignStatusChip status={c.status} />
        <ChannelLabel channel={c.channel} />
        {c.startedAt ? (
          <span className="text-ink-muted text-[13px]">
            {t("startedOn", { date: formatDate(c.startedAt) })}
          </span>
        ) : null}
      </div>
      {c.status === "sending" ? <Alert className="mb-5">{t("report.sendingNote")}</Alert> : null}
      {c.status === "scheduled" && c.sendOn ? (
        <Alert className="mb-5">
          {t("report.scheduledNote", { date: formatDate(c.sendOn), n: n.people })}
        </Alert>
      ) : null}
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="campaign-counts">
        <KpiCard label={t("report.people")} value={n.people} icon={Users} />
        <KpiCard label={t("report.sent")} value={n.sent} icon={Send} />
        {wa ? (
          <KpiCard
            label={t("report.read")}
            value={n.read}
            icon={CheckCheck}
            hint={t("deliveredLine", { delivered: n.delivered })}
          />
        ) : (
          <KpiCard label={t("report.failed")} value={n.failed} icon={XCircle} />
        )}
        <KpiCard label={t("report.skipped")} value={n.skipped} icon={UserMinus} />
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Card>
          <CardBody>
            <h2 className="text-brand-900 text-xl font-semibold tracking-tight">
              {t("report.peopleTitle")}
            </h2>
            <p className="text-ink-muted mt-1 text-[13px]">{t("report.peopleHint")}</p>
            {!d.people.length ? (
              <p className="text-ink-muted mt-4 text-[14px]">{t("report.noPeople")}</p>
            ) : (
              <ul className="divide-line mt-3 divide-y" data-testid="campaign-people">
                {d.people.map((p) => {
                  const state = p.status === "sent" && p.messageStatus ? p.messageStatus : p.status;
                  const label =
                    p.status === "sent" && p.messageStatus
                      ? t(`report.message.${p.messageStatus}`)
                      : t(`report.recipient.${p.status}`);
                  return (
                    <li
                      key={p.leadId}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                    >
                      <Link
                        href={`/leads/${p.leadId}`}
                        className="tap-area text-ink hover:text-brand-900 focus-visible:ring-brand-600 rounded text-[14px] font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
                      >
                        {p.name}
                      </Link>
                      <span className="flex items-center gap-2">
                        {p.skipReason ? (
                          <span className="text-ink-muted text-[12px]">
                            {t(`report.reason.${p.skipReason}`)}
                          </span>
                        ) : null}
                        <StatusChip tone={PERSON_TONE[state] ?? "neutral"}>{label}</StatusChip>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardBody>
        </Card>
        <div className="space-y-5">
          <Card>
            <CardBody>
              <h2 className="text-brand-900 text-xl font-semibold tracking-tight">
                {t("report.resultsTitle")}
              </h2>
              <p className="text-ink-muted mt-1 text-[13px]">{t("report.resultsHint")}</p>
              <dl className="mt-4 grid grid-cols-2 gap-3">
                <div className="glass-inset rounded-2xl p-3">
                  <dt className="text-ink-muted flex items-center gap-1.5 text-[12px]">
                    <CalendarCheck2 className="size-4" aria-hidden /> {t("report.visits")}
                  </dt>
                  <dd className="text-brand-900 text-kpi font-semibold">{d.results.visits}</dd>
                </div>
                <div className="glass-inset rounded-2xl p-3">
                  <dt className="text-ink-muted flex items-center gap-1.5 text-[12px]">
                    <Handshake className="size-4" aria-hidden /> {t("report.bookings")}
                  </dt>
                  <dd className="text-brand-900 text-kpi font-semibold">{d.results.bookings}</dd>
                </div>
              </dl>
            </CardBody>
          </Card>
          <Card>
            <CardBody>
              <h2 className="text-brand-900 text-xl font-semibold tracking-tight">
                {t("report.messageTitle")}
              </h2>
              {wa ? (
                <>
                  <p className="text-ink-soft mt-2 text-[13px]">{d.templateLabel}</p>
                  <p className="glass-inset text-ink mt-2 rounded-xl p-3 text-[14px] whitespace-pre-wrap">
                    {d.templateBody}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-ink mt-2 text-[14px] font-medium">{c.emailSubject}</p>
                  <p className="glass-inset text-ink mt-2 rounded-xl p-3 text-[14px] whitespace-pre-wrap">
                    {c.emailBody}
                  </p>
                </>
              )}
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}
