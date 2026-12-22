"use client";
import { useNow } from "next-intl";
import { OverdueChip } from "@/components/leads/bits";
import { SmartLists } from "@/components/leads/smart-lists";
import { TaskRow, VisitRow, type TaskItem, type VisitItem } from "@/components/followups/rows";
import { LiveBoard } from "@/components/visits/visit-board";

const HOUR = 3_600_000;
const id = (n: number) => `00000000-0000-0000-0000-0000000000${String(n).padStart(2, "0")}`;

/** Follow-up components (M4) for the /design page. Sample data is fictional. */
export function FollowupSamples() {
  const now = useNow();
  const at = (h: number) => new Date(now.getTime() + h * HOUR);
  const task = (n: number, title: string, h: number, high = false): TaskItem => ({
    id: id(n),
    leadId: id(90),
    leadName: "Riya Desai",
    title,
    kind: "call",
    priority: high ? "high" : "normal",
    dueAt: at(h),
    assigneeId: id(91),
    assigneeName: "Arjun Desai",
  });
  const visit = (n: number, h: number, over: Partial<VisitItem> = {}): VisitItem => ({
    id: id(n),
    leadId: id(90),
    leadName: "Riya Desai",
    projectId: null,
    projectName: "Sample Heights",
    agentId: id(91),
    agentName: "Arjun Desai",
    scheduledAt: at(h),
    durationMinutes: 60,
    status: "scheduled",
    pickup: false,
    hasPickupAddress: false,
    pickupAt: null,
    pickupNote: null,
    interest: null,
    rating: null,
    ...over,
  });
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <ul>
          <TaskRow
            task={task(1, "Call back about the price sheet", -2, true)}
            canManage={false}
            now={now}
            showLead
          />
          <TaskRow
            task={task(2, "Share the payment plan", 3)}
            canManage={false}
            now={now}
            showLead
          />
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <OverdueChip n={2} />
        </div>
        <SmartLists
          lists={[
            { id: id(10), name: "Hot, no next step", filters: { stage: "hot" }, shared: true },
            { id: id(11), name: "My NRI buyers", filters: { tag: "nri" }, shared: false },
          ]}
          active={id(10)}
          canShare={false}
          current={{}}
          onPick={() => undefined}
        />
      </div>
      <ul>
        <VisitRow
          v={visit(3, 4, { pickup: true, pickupAt: at(3.5), pickupNote: "Sedan" })}
          canManage={false}
          now={now}
        />
        <VisitRow
          v={visit(4, -30, { status: "done", interest: "hot", rating: 4 })}
          canManage={false}
          now={now}
        />
        <VisitRow v={visit(5, 26, { status: "confirmed" })} canManage={false} now={now} compact />
      </ul>
    </div>
  );
}

/** M31 site visit day for the /design page: live stages, check-in, feedback, buyer rating. */
export function VisitDaySamples() {
  const now = useNow();
  const at = (h: number) => new Date(now.getTime() + h * HOUR);
  const base: VisitItem = {
    id: id(40),
    leadId: id(90),
    leadName: "Riya Desai",
    projectId: null,
    projectName: "Sample Heights",
    agentId: id(91),
    agentName: "Arjun Desai",
    scheduledAt: at(1),
    durationMinutes: 60,
    status: "confirmed",
    pickup: false,
    hasPickupAddress: false,
    pickupAt: null,
    pickupNote: null,
    interest: null,
    rating: null,
    stage: null,
    arrivedAt: null,
    checkinDistanceM: null,
    checkinNoLocation: false,
    liked: [],
    concerns: [],
    nextStep: null,
    buyerRating: null,
    buyerComment: null,
    ratingOpen: false,
  };
  return (
    <div className="space-y-4">
      <LiveBoard
        live={{ planned: 3, on_the_way: 1, at_site: 2, done: 4, no_show: 1, ratings: [5, 4, 5] }}
      />
      <ul className="glass-shine rounded-[var(--radius-card)] px-5 py-1">
        <VisitRow
          v={{ ...base, id: id(41), stage: "on_the_way", leadName: "Kabir Shah" }}
          canManage={false}
          now={now}
        />
        <VisitRow
          v={{
            ...base,
            id: id(42),
            scheduledAt: at(-0.3),
            stage: "at_site",
            arrivedAt: at(-0.4),
            checkinDistanceM: 85,
          }}
          canManage={false}
          now={now}
        />
        <VisitRow
          v={{
            ...base,
            id: id(43),
            leadName: "Meera Iyer",
            scheduledAt: at(-3),
            status: "done",
            interest: "hot",
            arrivedAt: at(-3.1),
            checkinDistanceM: 1400,
            liked: ["location", "view"],
            concerns: ["price"],
            nextStep: "family_visit",
            buyerRating: 5,
            buyerComment: "Very patient with our questions.",
          }}
          canManage={false}
          now={now}
        />
      </ul>
    </div>
  );
}
