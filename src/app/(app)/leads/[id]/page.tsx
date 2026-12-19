import { notFound } from "next/navigation";
import { LeadDetailView } from "@/components/leads/lead-detail";
import { load } from "@/server/ops/page";
import { leadFollowups } from "@/server/queries/followups";
import { customPanel } from "@/server/queries/custom-fields";
import { getLead, leadFormOptions } from "@/server/queries/leads";
import { leadMatches } from "@/server/queries/matching";
import { storageEnabled } from "@/server/storage";

export const metadata = { title: "Lead" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const d = await load(() => getLead.run({ leadId: id }));
  const opts = await load(() => leadFormOptions.run({}));
  const f = await load(() => leadFollowups.run({ leadId: id }));
  const m = await load(() => leadMatches.run({ leadId: id }));
  const custom = {
    lead: await customPanel("lead", d.lead.id),
    contact: await customPanel("contact", d.contact.id),
  };
  return (
    <LeadDetailView
      d={d}
      members={opts.members}
      projectOptions={opts.projects}
      storage={storageEnabled()}
      f={f}
      m={m}
      custom={custom}
    />
  );
}
