"use client";
import { DataRequestsPanel, type DataRequestItem } from "@/components/settings/data-requests";

const ROWS: DataRequestItem[] = [
  {
    id: "00000000-0000-0000-0000-000000000001",
    kind: "erasure",
    channel: "email",
    status: "open",
    receivedOn: "2026-11-10",
    dueOn: "2026-12-10",
    details: "Asked us to delete everything after buying elsewhere.",
    resolution: null,
    resolvedAt: null,
    contactId: "00000000-0000-0000-0000-000000000011",
    contactName: "Asha Patel",
    erased: false,
    leadId: null,
    createdByName: "Kavya Shah",
  },
  {
    id: "00000000-0000-0000-0000-000000000002",
    kind: "access",
    channel: "phone",
    status: "done",
    receivedOn: "2026-12-01",
    dueOn: "2026-12-31",
    details: null,
    resolution: "Report sent by email.",
    resolvedAt: new Date("2026-12-03T10:00:00Z"),
    contactId: "00000000-0000-0000-0000-000000000012",
    contactName: "Rohan Mehta",
    erased: false,
    leadId: null,
    createdByName: "Rakesh Patel",
  },
];

/** Data request cards (M9) for the /design page. Sample data is fictional. */
export function PrivacySamples() {
  return <DataRequestsPanel rows={ROWS} today="2026-12-18" />;
}
