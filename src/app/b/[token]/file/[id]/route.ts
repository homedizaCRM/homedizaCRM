import { z } from "zod";
import { buyerFile } from "@/server/domain/buyer-portal";
import { readBuyerCookie } from "@/server/http/buyer-cookie";
import { fileResponse } from "@/server/http/file-response";
import { defineRoute } from "@/server/ops/route";
import { storageEnabled } from "@/server/storage";

export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404 });

/**
 * A receipt or shared document on a buyer's page. The firm comes only from the link token; the
 * buyer's session cookie must be for that link, and the file must belong to its booking (a payment
 * receipt, or a lead document the firm shared). Audited, then a 60-second grant.
 */
export const GET = defineRoute({
  name: "buyerPortal.file",
  method: "GET",
  auth: "public",
  input: z.object({
    token: z.string().min(40).max(120),
    id: z.uuid(),
    download: z.enum(["1"]).optional(),
  }),
  rateLimit: { limit: 120, windowSeconds: 60 },
  probe: null,
  probeExemptReason:
    "Public buyer page file. The firm comes only from the server-verified link token, a session made for that link is required, and the file must belong to its booking; covered by test/db/buyer-portal.test.ts.",
  handler: async ({ input, meta }) => {
    if (!storageEnabled()) return notFound();
    const f = await buyerFile(input.token, await readBuyerCookie(), input.id, meta);
    if (!f) return notFound();
    return fileResponse(f.tenantId, f.attachment, input.download === "1");
  },
});
