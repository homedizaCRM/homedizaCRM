"use server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { record } from "@/server/audit";
import { leases, units } from "@/server/db/schema";
import { getUnitRow, saveUnit, unitInput } from "@/server/domain/inventory";
import {
  createOwner,
  createOwnerInput,
  getVisibleOwner,
  ownerInput,
  updateOwner,
} from "@/server/domain/owners";
import { defineAction } from "@/server/ops/define";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/ops/errors";
import { canSaveListing } from "@/server/policy";
import { LISTING_STATUSES } from "@/lib/inventory-options";

// ---- Owners (M11) ----------------------------------------------------------------------------------

export const createOwnerAction = defineAction({
  name: "owners.create",
  auth: "tenant",
  permission: "owner.manage",
  input: createOwnerInput,
  probe: () => ({
    name: "Probe Owner",
    phone: "98250 00999",
    consent: { source: "call", confirmed: true },
  }),
  rateLimit: { limit: 60, windowSeconds: 600 },
  handler: ({ tx, ctx, input, actor }) => createOwner(tx, ctx, actor, input),
});

export const updateOwnerAction = defineAction({
  name: "owners.update",
  auth: "tenant",
  permission: "owner.manage",
  input: ownerInput.extend({ ownerId: z.uuid() }),
  probe: (b) => ({ ownerId: b.ownerContactId, name: "Hijacked" }),
  handler: ({ tx, ctx, input, actor }) => {
    const { ownerId, ...fields } = input;
    return updateOwner(tx, ctx, actor, ownerId, fields);
  },
});

// ---- Their listings ------------------------------------------------------------------------------------

/** Rental and resale listings of an owner. Project units stay with `units.save` (inventory.manage). */
export const saveListingAction = defineAction({
  name: "listings.save",
  auth: "tenant",
  permission: "owner.manage",
  input: z.object({
    ownerId: z.uuid(),
    unitId: z.uuid().nullable().default(null),
    unit: unitInput,
  }),
  probe: (b) => [
    {
      ownerId: b.ownerContactId,
      unit: {
        listingKind: "rental",
        unitNumber: "P-1",
        propertyType: "apartment",
        locality: "X",
        rent: "25000",
      },
    },
    {
      ownerId: b.ownerContactId,
      unitId: b.rentalUnitId,
      unit: {
        listingKind: "rental",
        unitNumber: "P-1",
        propertyType: "apartment",
        locality: "X",
        rent: "25000",
      },
    },
  ],
  handler: async ({ tx, ctx, input, actor }) => {
    if (input.unit.listingKind === "primary")
      throw new ValidationError("Project units are added on the project.");
    const owner = await getVisibleOwner(tx, ctx, input.ownerId);
    if (input.unitId) {
      const u = await getUnitRow(tx, input.unitId);
      if (u.ownerId !== owner.id) throw new NotFoundError();
    }
    return saveUnit(tx, ctx, actor, input.unitId, { ...input.unit, ownerId: owner.id });
  },
});

/** Mark an owner's listing available, blocked, rented or sold. */
export const setListingStatusAction = defineAction({
  name: "listings.setStatus",
  auth: "tenant",
  permission: "owner.manage",
  input: z.object({ unitId: z.uuid(), status: z.enum(LISTING_STATUSES) }),
  probe: (b) => ({ unitId: b.rentalUnitId, status: "rented" }),
  handler: async ({ tx, ctx, input, actor }) => {
    const u = await getUnitRow(tx, input.unitId);
    if (!u.ownerId) throw new NotFoundError();
    await getVisibleOwner(tx, ctx, u.ownerId);
    if (!canSaveListing(ctx, u.listingKind)) throw new ForbiddenError("owner.manage");
    if (input.status === "rented" && u.listingKind !== "rental")
      throw new ValidationError("Only rental homes can be marked rented.");
    if (input.status === "sold" && u.listingKind !== "resale")
      throw new ValidationError("Only resale homes can be marked sold.");
    if (u.status === input.status) return { id: u.id };
    const [active] = await tx
      .select({ id: leases.id })
      .from(leases)
      .where(and(eq(leases.unitId, u.id), eq(leases.status, "active")))
      .limit(1);
    if (active) throw new ValidationError("This home has a lease. End or renew the lease instead.");
    await tx
      .update(units)
      .set({ status: input.status, holdUntil: null, holdBy: null, holdNote: null })
      .where(eq(units.id, u.id));
    await record(tx, actor, {
      action: "unit.status",
      entityType: "unit",
      entityId: u.id,
      before: { status: u.status },
      after: { status: input.status },
    });
    return { id: u.id };
  },
});
