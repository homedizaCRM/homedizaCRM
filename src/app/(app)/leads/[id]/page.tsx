import { notFound } from "next/navigation";
import { LeadDetailView } from "@/components/leads/lead-detail";
import { load } from "@/server/ops/page";
import { leadFollowups } from "@/server/queries/followups";
import { leadRegistration } from "@/server/queries/channel-partners";
import { customPanel } from "@/server/queries/custom-fields";
import { getLead, leadFormOptions } from "@/server/queries/leads";
import { leadMatches } from "@/server/queries/matching";
import { leadQuotesQuery } from "@/server/queries/quotes";
import { leadScoreQuery } from "@/server/queries/lead-scores";
import { leadReferralQuery } from "@/server/queries/referrals";
import { leadEoisQuery } from "@/server/queries/eoi";
import { leadOffersQuery } from "@/server/queries/resale";
import { istDateKey } from "@/lib/format";
import { storageEnabled } from "@/server/storage";
import { leadPulse } from "@/lib/analytics";

export const metadata = { title: "Lead" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  // Everything the screen needs, fetched at once rather than one after another.
  const [d, opts, f, m, leadCustom, registration, quotes, score, referral, eoi, offers] =
    await Promise.all([
      load(() => getLead.run({ leadId: id })),
      load(() => leadFormOptions.run({})),
      load(() => leadFollowups.run({ leadId: id })),
      load(() => leadMatches.run({ leadId: id })),
      customPanel("lead", id),
      load(() => leadRegistration.run({ leadId: id })),
      load(() => leadQuotesQuery.run({ leadId: id })),
      load(() => leadScoreQuery.run({ leadId: id })),
      load(() => leadReferralQuery.run({ leadId: id })),
      load(() => leadEoisQuery.run({ leadId: id })),
      load(() => leadOffersQuery.run({ leadId: id })),
    ]);
  const custom = { lead: leadCustom, contact: await customPanel("contact", d.contact.id) };
  return (
    <LeadDetailView
      d={d}
      members={opts.members}
      projectOptions={opts.projects}
      storage={storageEnabled()}
      f={f}
      m={m}
      custom={custom}
      registration={registration}
      quotes={quotes}
      score={score}
      referral={referral}
      eoi={{ data: eoi, today: istDateKey(new Date()) }}
      offers={offers}
      pulse={leadPulse(d.timeline, d.lead.createdAt, new Date())}
    />
  );
}
