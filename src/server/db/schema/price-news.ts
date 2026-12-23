/**
 * M37 price news.
 *
 * `unit_price_events`: a unit was added or its sale price changed (from the unit form, a price
 * sheet or a spreadsheet upload). No personal data.
 * `price_alerts`: someone told matching buyers about a project's news (a price drop, new homes, a
 * price rise coming, or prices that went up), with how many were sent and skipped.
 * `price_alert_recipients`: which leads got it, so a buyer is not told about the same project
 * again within 14 days. Ids only; pruned after two years by the retention job.
 */
import {
  bigint,
  date,
  index,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { PriceAlertKind, PriceEventKind, PriceEventSource } from "@/lib/price-news";
import { createdAt, pk, tenantId, tenantIsolation } from "./_helpers";
import { leads } from "./crm";
import { projects, units } from "./inventory";

export const unitPriceEvents = pgTable(
  "unit_price_events",
  {
    id: pk(),
    tenantId: tenantId(),
    unitId: uuid()
      .notNull()
      .references(() => units.id, { onDelete: "cascade" }),
    projectId: uuid().references(() => projects.id, { onDelete: "cascade" }),
    kind: text().$type<PriceEventKind>().notNull(),
    oldPaise: bigint({ mode: "bigint" }),
    newPaise: bigint({ mode: "bigint" }),
    source: text().$type<PriceEventSource>().notNull(),
    changedBy: uuid(),
    createdAt: createdAt(),
  },
  (t) => [
    index("unit_price_events_project_idx").on(t.tenantId, t.projectId, t.createdAt),
    index("unit_price_events_unit_idx").on(t.tenantId, t.unitId, t.createdAt),
    tenantIsolation(),
  ],
);

export const priceAlerts = pgTable(
  "price_alerts",
  {
    id: pk(),
    tenantId: tenantId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    kind: text().$type<PriceAlertKind>().notNull(),
    headline: text().notNull(),
    effectiveOn: date(),
    templateId: uuid().notNull(),
    sentBy: uuid().notNull(),
    sentCount: integer().notNull().default(0),
    skippedCount: integer().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index("price_alerts_project_idx").on(t.tenantId, t.projectId, t.createdAt),
    tenantIsolation(),
  ],
);

export const priceAlertRecipients = pgTable(
  "price_alert_recipients",
  {
    id: pk(),
    tenantId: tenantId(),
    alertId: uuid()
      .notNull()
      .references(() => priceAlerts.id, { onDelete: "cascade" }),
    leadId: uuid()
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    projectId: uuid().notNull(),
    messageId: uuid(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("price_alert_recipients_uq").on(t.tenantId, t.alertId, t.leadId),
    index("price_alert_recipients_lead_idx").on(t.tenantId, t.leadId, t.projectId, t.createdAt),
    tenantIsolation(),
  ],
);
