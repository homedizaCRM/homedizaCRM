import { z } from "zod";
import { unitTemplateCsv } from "@/server/domain/inventory";
import { defineRoute } from "@/server/ops/route";

export const dynamic = "force-dynamic";

/** The bulk unit upload template (sample rows, fictional). */
export const GET = defineRoute({
  name: "units.template",
  method: "GET",
  auth: "tenant",
  permission: "inventory.manage",
  input: z.object({}),
  probe: null,
  probeExemptReason: "Static sample file; reads no tenant data.",
  handler: async () =>
    new Response(`\uFEFF${unitTemplateCsv()}`, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="homediza-units-template.csv"',
        "Cache-Control": "private, no-store",
      },
    }),
});
