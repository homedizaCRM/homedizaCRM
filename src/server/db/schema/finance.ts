/**
 * M47 firm expenses.
 *
 * `expenses`: what the firm spent (rent, salaries, office, travel, CA fees …): the day, category,
 * total paid with the GST in it, who it was paid to, how, an optional project it was for, and
 * whether it repeats every month. A regular cost copied into the next month points back at the
 * row it came from (`copied_from_id`, at most one copy per row). Bills are attachments of entity
 * type "expense". Books of account are kept eight years; the retention job removes older rows.
 * No customer data is stored here.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  date,
  index,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { EXPENSE_CATEGORIES } from "@/lib/finance";
import { createdAt, pk, tenantId, tenantIsolation, updatedAt } from "./_helpers";
import { paymentMode } from "./bookings";
import { projects } from "./inventory";

export const expenseCategory = pgEnum("expense_category", EXPENSE_CATEGORIES);

export const expenses = pgTable(
  "expenses",
  {
    id: pk(),
    tenantId: tenantId(),
    spentOn: date().notNull(),
    category: expenseCategory().notNull(),
    /** Total paid, GST included. */
    amountPaise: bigint({ mode: "bigint" }).notNull(),
    /** The GST inside the amount (input credit); profit counts amount − GST. */
    gstPaise: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`0`),
    paidTo: text(),
    note: text(),
    mode: paymentMode().notNull().default("neft"),
    reference: text(),
    projectId: uuid().references(() => projects.id, { onDelete: "set null" }),
    recurring: boolean().notNull().default(false),
    copiedFromId: uuid().references((): AnyPgColumn => expenses.id, { onDelete: "set null" }),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("expenses_spent_idx").on(t.tenantId, t.spentOn),
    index("expenses_project_idx").on(t.tenantId, t.projectId),
    uniqueIndex("expenses_copied_from_uq")
      .on(t.tenantId, t.copiedFromId)
      .where(sql`copied_from_id IS NOT NULL`),
    tenantIsolation(),
  ],
);
