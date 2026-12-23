/**
 * M45 construction progress.
 *
 * `construction_stages`: a project's (or one tower's) building stages in order ("Plinth", "Slab 5",
 * "Plaster"), with a planned date and the day it was completed. Completing a stage makes the
 * installments linked to it (`booking_payments.stage_id`) due, `tenant_settings.demand_due_days`
 * later.
 * `construction_updates`: dated progress notes for a project or tower, optionally about a stage,
 * with photos (attachments of entity type "construction_update") and whether buyers see them on
 * their page. No personal data.
 */
import { boolean, date, index, integer, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";
import { projects, towers } from "./inventory";

export const constructionStages = pgTable(
  "construction_stages",
  {
    id: pk(),
    tenantId: tenantId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** Null = the whole project. */
    towerId: uuid().references(() => towers.id, { onDelete: "cascade" }),
    name: text().notNull(),
    position: integer().notNull().default(0),
    plannedOn: date(),
    completedOn: date(),
    createdBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("construction_stages_project_idx").on(t.tenantId, t.projectId, t.position),
    tenantIsolation(),
  ],
);

export const constructionUpdates = pgTable(
  "construction_updates",
  {
    id: pk(),
    tenantId: tenantId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    towerId: uuid().references(() => towers.id, { onDelete: "cascade" }),
    stageId: uuid().references(() => constructionStages.id, { onDelete: "set null" }),
    title: text().notNull(),
    body: text(),
    postedOn: date().notNull(),
    sharedWithBuyers: boolean().notNull().default(true),
    createdBy: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("construction_updates_project_idx").on(t.tenantId, t.projectId, t.postedOn),
    tenantIsolation(),
  ],
);
