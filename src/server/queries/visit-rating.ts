import "server-only";
import { z } from "zod";
import { openRating } from "@/server/domain/visit-rating";
import { defineQuery } from "@/server/ops/define";

export const publicRatingQuery = defineQuery({
  name: "visitRating.public",
  auth: "public",
  input: z.object({ token: z.string().min(40).max(120) }),
  rateLimit: { limit: 60, windowSeconds: 600, by: "ip" },
  probe: null,
  probeExemptReason:
    "Public visit rating page. The firm comes only from the server-verified rating token; returns the firm, project and first names only; covered by test/db/visit-day.test.ts.",
  handler: ({ input }) => openRating(input.token),
});
