import "server-only";
import type { AuditActor } from "@/server/audit";
import type { Tx } from "@/server/db/client";
import { unitPriceEvents } from "@/server/db/schema";
import { uuidv7 } from "@/lib/uuid";
import type { PriceEventSource } from "@/lib/price-news";

/**
 * M37: note that units were added or their sale price changed, for Inventory → Price news. A
 * change is only kept when both prices are known and differ (a first price is not news).
 */
export type PriceEventInput = {
  unitId: string;
  projectId: string | null;
  oldPaise: bigint | null;
  newPaise: bigint | null;
  added?: boolean;
};

export async function recordPriceEvents(
  tx: Tx,
  actor: AuditActor,
  rows: PriceEventInput[],
  source: PriceEventSource,
) {
  const values = rows
    .filter(
      (r) => r.added || (r.oldPaise !== null && r.newPaise !== null && r.oldPaise !== r.newPaise),
    )
    .map((r) => ({
      id: uuidv7(),
      tenantId: actor.tenantId,
      unitId: r.unitId,
      projectId: r.projectId,
      kind: r.added ? ("added" as const) : ("changed" as const),
      oldPaise: r.added ? null : r.oldPaise,
      newPaise: r.newPaise,
      source,
      changedBy: actor.userId,
    }));
  for (let i = 0; i < values.length; i += 500)
    await tx.insert(unitPriceEvents).values(values.slice(i, i + 500));
  return values.length;
}
