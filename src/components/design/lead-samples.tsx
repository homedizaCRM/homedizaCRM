"use client";
import { useState } from "react";
import { LeadCard, StageChip, TagInput, ToggleGroup } from "@/components/leads/bits";
import { VoiceRecorder } from "@/components/leads/lead-panels";
import { LeadRowActions } from "@/components/leads/lead-row-actions";

/** Lead components (M2) for the /design page. Sample data is fictional. */
export function LeadSamples() {
  const [bhk, setBhk] = useState<number[]>([2, 3]);
  const [tags, setTags] = useState<string[]>(["nri", "investor"]);
  const [voice, setVoice] = useState<string | null>(null);
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <StageChip name="New" tone="sky" />
          <StageChip name="Site visit" tone="violet" />
          <StageChip name="Negotiation" tone="orange" />
          <StageChip name="Won" tone="emerald" />
          <StageChip name="Lost" tone="rose" />
        </div>
        <ToggleGroup
          name="bhk"
          label="BHK"
          options={[1, 2, 3, 4, 5]}
          value={bhk}
          onChange={setBhk}
          render={(n) => `${n} BHK`}
        />
        <TagInput id="design-tags" value={tags} onChange={setTags} lowercase />
        <div className="flex items-center gap-3">
          <VoiceRecorder onDone={(_b, s) => setVoice(`${s}s`)} />
          {voice ? <span className="text-ink-muted text-[13px]">{voice}</span> : null}
        </div>
      </div>
      <LeadCard
        lead={{
          id: "00000000-0000-0000-0000-000000000000",
          name: "Riya Desai",
          phone: { display: "70XXXXXX12", masked: true },
          stageName: "Site visit",
          stageTone: "violet",
          ownerName: "Kavya Patel",
          budgetMinPaise: 85_00_000_00n,
          budgetMaxPaise: 1_10_00_000_00n,
          bhk: [3],
          localities: ["Bopal", "South Bopal"],
          lastActivityAt: new Date("2026-12-18T10:00:00+05:30"),
        }}
        actions={
          <LeadRowActions
            lead={{
              id: "00000000-0000-0000-0000-000000000000",
              name: "Riya Desai",
              ownerName: "Kavya Patel",
              phone: { display: "70XXXXXX12", masked: true },
            }}
          />
        }
      />
    </div>
  );
}
