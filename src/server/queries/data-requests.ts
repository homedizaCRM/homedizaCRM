import "server-only";
import { asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { contacts, dataRequests, leads, users } from "@/server/db/schema";
import { defineQuery } from "@/server/ops/define";
import { DATA_REQUEST_STATUSES } from "@/lib/data-requests";

export const dataRequestList = defineQuery({
  name: "dataRequests.list",
  auth: "tenant",
  permission: "privacy.manage",
  input: z.object({ status: z.enum(DATA_REQUEST_STATUSES).optional() }),
  probe: () => [{}, { status: "open" }],
  handler: async ({ tx, input }) => {
    const rows = await tx
      .select({
        id: dataRequests.id,
        kind: dataRequests.kind,
        channel: dataRequests.channel,
        status: dataRequests.status,
        receivedOn: dataRequests.receivedOn,
        dueOn: dataRequests.dueOn,
        details: dataRequests.details,
        resolution: dataRequests.resolution,
        resolvedAt: dataRequests.resolvedAt,
        contactId: dataRequests.contactId,
        contactName: contacts.name,
        erased: sql<boolean>`${contacts.anonymizedAt} is not null`,
        leadId: sql<
          string | null
        >`(select ${leads.id} from ${leads} where ${leads.contactId} = ${dataRequests.contactId} and ${leads.deletedAt} is null order by ${leads.createdAt} desc limit 1)`,
        createdByName: users.name,
      })
      .from(dataRequests)
      .leftJoin(contacts, eq(contacts.id, dataRequests.contactId))
      .leftJoin(users, eq(users.id, dataRequests.createdBy))
      .where(input.status ? eq(dataRequests.status, input.status) : undefined)
      .orderBy(
        sql`case when ${dataRequests.status} = 'open' then 0 else 1 end`,
        asc(dataRequests.dueOn),
        desc(dataRequests.createdAt),
      )
      .limit(200);
    return { rows };
  },
});
export type DataRequestRow = Awaited<ReturnType<typeof dataRequestList.run>>["rows"][number];
