import "server-only";
import { z } from "zod";
import { platformContext } from "@/server/context";
import { defineQuery } from "@/server/ops/define";
import { listFirms } from "@/server/platform";

/** Every firm's plan, for platform admins only (others get not found). */
export const platformFirms = defineQuery({
  name: "platform.firms",
  auth: "user",
  input: z.object({}),
  rateLimit: { limit: 60, windowSeconds: 600 },
  probe: () => ({}),
  handler: async ({ ctx }) => listFirms(await platformContext(ctx)),
});
