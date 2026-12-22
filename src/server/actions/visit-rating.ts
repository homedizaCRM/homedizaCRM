"use server";
import { submitRating, submitRatingInput } from "@/server/domain/visit-rating";
import { defineAction } from "@/server/ops/define";

export const submitVisitRatingAction = defineAction({
  name: "visitRating.submit",
  auth: "public",
  input: submitRatingInput,
  probe: null,
  probeExemptReason:
    "Public visit rating. The firm comes only from the server-verified rating token (blind-index lookup inside that firm under RLS); covered by test/db/visit-day.test.ts.",
  rateLimit: { limit: 20, windowSeconds: 900, by: "ip" },
  handler: ({ input, meta }) => submitRating(input, meta),
});
