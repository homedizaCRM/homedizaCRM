"use client";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/input";
import { Alert, Avatar } from "@/components/ui/misc";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { changeStageAction, deleteLeadAction, reassignLeadsAction } from "@/server/actions/leads";
import type { LeadFollowups } from "@/server/queries/followups";
import type { LeadMatchData } from "@/server/queries/matching";
import { LeadBookingsCard } from "@/components/bookings/lead-bookings";
import { LeadQuotesCard } from "@/components/quotes/lead-quotes";
import { LeadScoreCard, ScoreChip } from "@/components/scores/score";
import type { LeadScoreData } from "@/server/queries/lead-scores";
import { LeadPulseCard } from "@/components/leads/lead-pulse";
import type { LeadPulse } from "@/lib/analytics";
import type { LeadQuotesData } from "@/server/queries/quotes";
import type { LeadReferralData } from "@/server/queries/referrals";
import { LeadReferralCard } from "@/components/referrals/referrals";
import { LeadEoisCard } from "@/components/inventory/eoi";
import type { LeadEoisData } from "@/server/queries/eoi";
import { LeadOffersCard } from "@/components/inventory/resale";
import type { LeadOffersData } from "@/server/queries/resale";
import { LeadRegistrationNote } from "@/components/channel/channel-partners";
import type { LeadRegistration } from "@/server/queries/channel-partners";
import {
  CustomFieldsPanel,
  type CustomPanelData,
} from "@/components/custom-fields/custom-fields-panel";
import { LeadMatches } from "@/components/matching/lead-matches";
import type { LeadDetail } from "@/server/queries/leads";
import { LeadContactActions, LeadFollowupRail } from "@/components/followups/lead-followups";
import { formatDate } from "@/lib/format";
import { SlaChip, StageChip } from "./bits";
import { LostReasonDialog } from "@/components/winback/lost-reason";
import {
  ConsentPanel,
  ContactPanel,
  DocumentsPanel,
  DuplicatesPanel,
  RequirementPanel,
  Timeline,
} from "./lead-panels";
import { useRun } from "@/components/crm/use-run";

export function LeadDetailView({
  d,
  members,
  projectOptions,
  storage,
  f,
  m,
  custom,
  registration,
  quotes,
  score,
  pulse,
  referral,
  eoi,
  offers,
}: {
  /** M43: the buyer's pre-launch EOIs (and the projects taking them), with today's IST date. */
  eoi?: { data: LeadEoisData; today: string };
  offers?: LeadOffersData;
  /** M38: the buyer's referral code and link, and who referred them. */
  referral?: LeadReferralData;
  /** M27: the lead's score and its reasons. */
  score?: LeadScoreData;
  /** M41: engagement at a glance (touches, last touch, touches per week). */
  pulse?: LeadPulse;
  /** M26: the lead's quotes (cost sheets). */
  quotes?: LeadQuotesData;
  custom?: { lead: CustomPanelData | null; contact: CustomPanelData | null };
  /** M19: the channel partner who registered this buyer (staff only). */
  registration?: LeadRegistration;
  d: LeadDetail;
  f: LeadFollowups;
  m: LeadMatchData;
  members: { userId: string; name: string }[];
  projectOptions: { id: string; name: string }[];
  storage: boolean;
}) {
  const t = useTranslations("leads");
  const td = useTranslations("leads.detail");
  const tcf = useTranslations("customFields");
  const router = useRouter();
  const phone = d.contact.phone;
  const { run, pending, error } = useRun();
  const [owner, setOwner] = useState(d.lead.ownerId ?? "");

  // M36: a lost stage asks why (from a short list) before it saves.
  const [losing, setLosing] = useState<{ id: string; name: string } | null>(null);
  const changeStage = (stageId: string) => {
    const s = d.stages.find((x) => x.id === stageId);
    if (s?.category === "lost") return setLosing({ id: s.id, name: s.name });
    run(() => changeStageAction({ leadId: d.lead.id, stageId }));
  };
  const lostDialog = (
    <LostReasonDialog
      open={!!losing}
      onOpenChange={(o) => !o && setLosing(null)}
      stageName={losing?.name ?? ""}
      onConfirm={(v) => {
        const stageId = losing!.id;
        setLosing(null);
        run(() =>
          changeStageAction({
            leadId: d.lead.id,
            stageId,
            lostReasonCode: v.code,
            lostReason: v.note.trim() || null,
          }),
        );
      }}
    />
  );

  const deleteButton = d.can.remove ? (
    <Button
      variant="ghost"
      className="w-full text-rose-700"
      disabled={pending}
      onClick={() =>
        confirm(td("deleteConfirm")) &&
        run(
          () => deleteLeadAction({ leadId: d.lead.id }),
          () => router.push("/leads"),
        )
      }
    >
      {td("delete")}
    </Button>
  ) : null;
  return (
    <div className="space-y-5">
      {lostDialog}
      {/* Sticky header: name, stage, owner, call, WhatsApp */}
      <div className="glass-shine sticky top-2 z-20 rounded-[var(--radius-card)] p-4 sm:p-5">
        <Link
          href="/leads"
          className="text-ink-muted hover:text-brand-900 tap-area mb-2 inline-flex items-center gap-1 text-[13px]"
        >
          <ArrowLeft className="size-4" aria-hidden /> {td("back")}
        </Link>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-brand-900 truncate text-2xl font-semibold tracking-tight">
                {d.contact.name}
              </h1>
              {d.stage ? <StageChip name={d.stage.name} tone={d.stage.tone} /> : null}
              {score?.score ? (
                <ScoreChip score={score.score.score} band={score.score.band} />
              ) : null}
              <SlaChip
                dueAt={d.lead.firstResponseDueAt}
                respondedAt={d.lead.firstRespondedAt}
                closed={d.stage?.category !== "open"}
              />
            </div>
            <p className="text-ink-muted mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
              {phone ? <span className="text-ink-soft tabular-nums">{phone.display}</span> : null}
              <span className="inline-flex items-center gap-1.5">
                <Avatar name={d.lead.ownerName ?? "?"} className="size-5 text-[9px]" />
                {d.lead.ownerName ?? t("unassigned")}
              </span>
              <span>{td("createdOn", { date: formatDate(d.lead.createdAt) })}</span>
            </p>
          </div>
          <LeadContactActions
            leadId={d.lead.id}
            leadName={d.contact.name}
            ownerName={d.lead.ownerName}
            phone={phone}
            f={f}
          />
        </div>
      </div>

      {error ? <Alert tone="error">{error}</Alert> : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Tabs defaultValue="details" className="min-w-0">
          <TabsList className="mb-4 max-w-full overflow-x-auto">
            <TabsTrigger value="details">{td("tabs.details")}</TabsTrigger>
            <TabsTrigger value="activity">{td("tabs.activity")}</TabsTrigger>
            <TabsTrigger value="matches">{td("tabs.matches")}</TabsTrigger>
            <TabsTrigger value="documents">{td("tabs.documents")}</TabsTrigger>
          </TabsList>
          <TabsContent value="details" className="space-y-5">
            <RequirementPanel d={d} projectOptions={projectOptions} />
            {custom?.lead ? (
              <CustomFieldsPanel entity="lead" id={d.lead.id} data={custom.lead} />
            ) : null}
            <ContactPanel d={d} />
            {custom?.contact ? (
              <CustomFieldsPanel
                entity="contact"
                id={d.contact.id}
                data={custom.contact}
                title={tcf("contactTitle")}
              />
            ) : null}
            <ConsentPanel d={d} />
            <DuplicatesPanel d={d} />
          </TabsContent>
          <TabsContent value="activity">
            <Timeline d={d} />
          </TabsContent>
          <TabsContent value="matches">
            <LeadMatches leadId={d.lead.id} m={m} f={f} />
          </TabsContent>
          <TabsContent value="documents">
            <DocumentsPanel d={d} storage={storage} />
          </TabsContent>
        </Tabs>

        {/* Right rail: next task, stage, owner. On phones it comes first, right under the header. */}
        <aside className="order-first space-y-4 lg:order-none" aria-label={td("actions")}>
          {registration ? <LeadRegistrationNote reg={registration} /> : null}
          <LeadFollowupRail leadId={d.lead.id} f={f} />
          {pulse ? <LeadPulseCard p={pulse} /> : null}
          {score ? <LeadScoreCard data={score} /> : null}
          <LeadBookingsCard d={d} />
          {quotes ? <LeadQuotesCard leadId={d.lead.id} q={quotes} /> : null}
          {eoi ? <LeadEoisCard leadId={d.lead.id} d={eoi.data} today={eoi.today} /> : null}
          {offers && eoi ? (
            <LeadOffersCard leadId={d.lead.id} d={offers} today={eoi.today} />
          ) : null}
          {referral ? (
            <LeadReferralCard leadId={d.lead.id} name={d.contact.name} data={referral} />
          ) : null}
          <Card className="space-y-4 p-5">
            <Field label={td("stage")} htmlFor="rail-stage">
              <Select
                id="rail-stage"
                value={d.lead.stageId}
                disabled={!d.can.update || pending}
                onChange={(e) => changeStage(e.target.value)}
              >
                {d.stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
            {d.can.reassign ? (
              <Field label={td("owner")} htmlFor="rail-owner">
                <div className="flex gap-2">
                  <Select id="rail-owner" value={owner} onChange={(e) => setOwner(e.target.value)}>
                    {!d.lead.ownerId ? <option value="">{t("unassigned")}</option> : null}
                    {members.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.name}
                      </option>
                    ))}
                  </Select>
                  <Button
                    variant="secondary"
                    disabled={!owner || owner === d.lead.ownerId || pending}
                    onClick={() =>
                      run(() => reassignLeadsAction({ leadIds: [d.lead.id], ownerId: owner }))
                    }
                  >
                    {t("reassign")}
                  </Button>
                </div>
              </Field>
            ) : null}
            <p className="text-ink-muted text-[12px]">
              {td("lastActivity", { date: formatDate(d.lead.lastActivityAt) })}
            </p>
          </Card>
          {deleteButton ? <div className="hidden lg:block">{deleteButton}</div> : null}
        </aside>
        {deleteButton ? <div className="lg:hidden">{deleteButton}</div> : null}
      </div>
    </div>
  );
}
