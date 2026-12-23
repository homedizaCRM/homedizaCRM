import "server-only";
import { dashboardInput } from "@/server/domain/reports";
import { sourceQuality } from "@/server/domain/source-quality";
import { defineQuery } from "@/server/ops/define";
import { ForbiddenError } from "@/server/ops/errors";
import { can } from "@/server/policy";

/** Lead source quality for the period, in the caller's lead scope; money for firm-wide viewers. */
export const sourceQualityQuery = defineQuery({
  name: "reports.sources",
  auth: "tenant",
  permission: "report.read",
  input: dashboardInput,
  probe: () => ({ period: "fy" }),
  handler: ({ tx, ctx, input }) => {
    if (!can(ctx, "lead.read")) throw new ForbiddenError();
    return sourceQuality(tx, ctx, input.period);
  },
});
export type SourceQualityData = Awaited<ReturnType<typeof sourceQualityQuery.run>>;
