"use server";
import { and, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { record } from "@/server/audit";
import { savedReports } from "@/server/db/schema";
import { reportAllowed, reportSpec } from "@/server/domain/reports";
import { defineAction } from "@/server/ops/define";
import { ForbiddenError, NotFoundError } from "@/server/ops/errors";
import { canShareReports } from "@/server/policy";
import { uuidv7 } from "@/lib/uuid";
import { noAadhaar } from "@/lib/validation";

export const saveReportAction = defineAction({
  name: "reports.save",
  auth: "tenant",
  permission: "report.read",
  input: z.object({
    name: z.string().trim().min(2, "Give the report a name.").max(80).pipe(noAadhaar),
    spec: reportSpec,
    shared: z.boolean().default(false),
  }),
  probe: () => ({ name: "Probe report", spec: { entity: "leads", groupBy: "stage" } }),
  handler: async ({ tx, ctx, input, actor }) => {
    if (!reportAllowed(ctx, input.spec.entity)) throw new ForbiddenError();
    if (input.shared && !canShareReports(ctx)) throw new ForbiddenError();
    const id = uuidv7();
    const { entity, ...spec } = input.spec;
    await tx.insert(savedReports).values({
      id,
      tenantId: ctx.tenantId,
      name: input.name,
      entity,
      spec,
      userId: input.shared ? null : ctx.userId,
      createdBy: ctx.userId,
    });
    await record(tx, actor, {
      action: "report.create",
      entityType: "saved_report",
      entityId: id,
      after: { name: input.name, entity, shared: input.shared, groupBy: spec.groupBy },
    });
    return { id };
  },
});

export const deleteReportAction = defineAction({
  name: "reports.delete",
  auth: "tenant",
  permission: "report.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.savedReportId }),
  handler: async ({ tx, ctx, input, actor }) => {
    const [r] = await tx
      .select()
      .from(savedReports)
      .where(
        and(
          eq(savedReports.id, input.id),
          or(isNull(savedReports.userId), eq(savedReports.userId, ctx.userId)),
        ),
      );
    if (!r) throw new NotFoundError();
    if (r.userId === null && !canShareReports(ctx)) throw new ForbiddenError();
    await tx.delete(savedReports).where(eq(savedReports.id, r.id));
    await record(tx, actor, {
      action: "report.delete",
      entityType: "saved_report",
      entityId: r.id,
      before: { name: r.name, entity: r.entity },
    });
    return { ok: true };
  },
});
