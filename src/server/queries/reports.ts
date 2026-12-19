import "server-only";
import { and, asc, desc, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { memberships, pipelineStages, savedReports, users } from "@/server/db/schema";
import {
  dashboard,
  dashboardInput,
  groupableCustomFields,
  reportAllowed,
  reportSpec,
  runReport,
} from "@/server/domain/reports";
import { defineQuery } from "@/server/ops/define";
import { NotFoundError } from "@/server/ops/errors";
import { can, canExport, canShareReports } from "@/server/policy";

export const dashboardQuery = defineQuery({
  name: "reports.dashboard",
  auth: "tenant",
  permission: "report.read",
  input: dashboardInput,
  probe: () => ({ period: "fy" }),
  handler: async ({ tx, ctx, input }) => ({
    ...(await dashboard(tx, ctx, input.period)),
    canExport: canExport(ctx, "report"),
  }),
});
export type DashboardData = Awaited<ReturnType<typeof dashboardQuery.run>>;

export const runReportQuery = defineQuery({
  name: "reports.run",
  auth: "tenant",
  permission: "report.read",
  input: reportSpec,
  // The spec is echoed back, so no probe passes another firm's ids; scope is covered by db tests.
  probe: () => [
    { entity: "leads", groupBy: "stage" },
    { entity: "leads", groupBy: "custom:probe" },
    { entity: "bookings", groupBy: "project", measure: "commission" },
    { entity: "visits", groupBy: "agent" },
    { entity: "tasks", groupBy: "assignee" },
  ],
  handler: ({ tx, ctx, input }) => runReport(tx, ctx, input),
});
export type ReportData = Awaited<ReturnType<typeof runReportQuery.run>>;

/** The report builder's choices: entities allowed, people, stages, custom fields, saved reports. */
export const reportOptions = defineQuery({
  name: "reports.options",
  auth: "tenant",
  permission: "report.read",
  input: z.object({}),
  probe: () => ({}),
  handler: async ({ tx, ctx }) => {
    const entities = (["leads", "bookings", "visits", "tasks"] as const).filter((e) =>
      reportAllowed(ctx, e),
    );
    const people =
      can(ctx, "lead.read.team") || can(ctx, "lead.read.all") || can(ctx, "booking.manage")
        ? await tx
            .select({ id: users.id, name: users.name })
            .from(memberships)
            .innerJoin(users, eq(users.id, memberships.userId))
            .where(eq(memberships.status, "active"))
            .orderBy(asc(users.name))
        : [];
    const stages = can(ctx, "lead.read")
      ? await tx
          .select({
            id: pipelineStages.id,
            name: pipelineStages.name,
            category: pipelineStages.category,
          })
          .from(pipelineStages)
          .orderBy(asc(pipelineStages.position))
      : [];
    const saved = await tx
      .select({
        id: savedReports.id,
        name: savedReports.name,
        entity: savedReports.entity,
        spec: savedReports.spec,
        userId: savedReports.userId,
        createdBy: savedReports.createdBy,
      })
      .from(savedReports)
      .where(or(isNull(savedReports.userId), eq(savedReports.userId, ctx.userId)))
      .orderBy(desc(savedReports.createdAt));
    return {
      entities,
      people,
      stages,
      customFields: await groupableCustomFields(tx),
      saved: saved
        .filter((s) => reportAllowed(ctx, s.entity))
        .flatMap((s) => {
          const spec = reportSpec.safeParse({ ...s.spec, entity: s.entity });
          return spec.success
            ? [
                {
                  id: s.id,
                  name: s.name,
                  shared: s.userId === null,
                  mine: s.createdBy === ctx.userId,
                  spec: spec.data,
                },
              ]
            : [];
        }),
      can: {
        share: canShareReports(ctx),
        exportReport: canExport(ctx, "report"),
        exportLeads: canExport(ctx, "leads"),
      },
    };
  },
});
export type ReportOptions = Awaited<ReturnType<typeof reportOptions.run>>;

/** One saved report you may open (yours, or shared with the firm). */
export const savedReportQuery = defineQuery({
  name: "reports.saved",
  auth: "tenant",
  permission: "report.read",
  input: z.object({ id: z.uuid() }),
  probe: (b) => ({ id: b.savedReportId }),
  handler: async ({ tx, ctx, input }) => {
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
    const spec = reportSpec.safeParse({ ...r.spec, entity: r.entity });
    if (!spec.success || !reportAllowed(ctx, r.entity)) throw new NotFoundError();
    return { id: r.id, name: r.name, spec: spec.data };
  },
});
