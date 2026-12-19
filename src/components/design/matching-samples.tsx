"use client";
import { ReasonChips, ScoreRing } from "@/components/matching/lead-matches";
import type { MatchReason } from "@/lib/matching";

const REASONS: MatchReason[] = [
  { criterion: "project", fit: "good" },
  { criterion: "bhk", fit: "good" },
  { criterion: "locality", fit: "good" },
  { criterion: "budget", fit: "near", detail: "over" },
  { criterion: "possession", fit: "off" },
];

/** Matching components (M6) for the /design page. Sample data is fictional. */
export function MatchingSamples() {
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="flex items-center gap-4">
        {[100, 82, 61].map((s) => (
          <ScoreRing key={s} score={s} label={`${s}% fit`} />
        ))}
      </div>
      <ReasonChips reasons={REASONS} bhk={3} locality="Motera" />
    </div>
  );
}
