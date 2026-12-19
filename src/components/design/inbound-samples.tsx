"use client";
import { useNow } from "next-intl";
import { SlaChip } from "@/components/leads/bits";
import { InboundLog, SourceCard } from "@/components/settings/sources";

const MIN = 60_000;

/** Capture and routing components (M3) for the /design page. Sample data is fictional. */
export function InboundSamples() {
  const now = useNow().getTime();
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <SlaChip dueAt={new Date(now + 12 * MIN)} respondedAt={null} />
          <SlaChip dueAt={new Date(now + 3 * 60 * MIN)} respondedAt={null} />
          <SlaChip dueAt={new Date(now - 25 * MIN)} respondedAt={null} />
        </div>
        <SourceCard
          s={{
            id: "00000000-0000-0000-0000-000000000001",
            channel: "web_form",
            name: "Website enquiry form",
            leadSource: "website",
            subSource: null,
            projectId: null,
            projectName: null,
            form: null,
            active: true,
            lastReceivedAt: null,
            metaReady: true,
            url: null,
            formUrl: null,
            verifyToken: null,
            googleKey: null,
            last30: { total: 42, created: 37, problems: 1 },
          }}
          projects={[]}
          canManage={false}
          pending={false}
          onTest={() => undefined}
          onRotate={() => undefined}
          onDelete={() => undefined}
        />
      </div>
      <InboundLog
        canManage={false}
        rows={[
          {
            id: "00000000-0000-0000-0000-000000000002",
            channel: "portal_email",
            status: "created",
            error: null,
            receivedAt: new Date("2026-12-18T10:05:00+05:30"),
            sourceName: "99acres emails",
            leadId: null,
            leadName: "Riya Desai",
          },
          {
            id: "00000000-0000-0000-0000-000000000003",
            channel: "missed_call",
            status: "re_enquiry",
            error: null,
            receivedAt: new Date("2026-12-18T09:40:00+05:30"),
            sourceName: "Missed-call number",
            leadId: null,
            leadName: "Arjun Shah",
          },
          {
            id: "00000000-0000-0000-0000-000000000004",
            channel: "webhook",
            status: "invalid",
            error: "missing phone",
            receivedAt: new Date("2026-12-18T09:12:00+05:30"),
            sourceName: "Zapier",
            leadId: null,
            leadName: null,
          },
        ]}
      />
    </div>
  );
}
