import "server-only";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { diff, record, type AuditActor } from "@/server/audit";
import { blindIndex, decryptOptional, encryptField, encryptOptional } from "@/server/crypto";
import type { Tx } from "@/server/db/client";
import { contacts } from "@/server/db/schema";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { contactScope, ownerContactScope, type PolicySubject } from "@/server/policy";
import { CONSENT_SOURCES } from "@/lib/lead-options";
import { maskEmail, maskPhone, normalizeEmail } from "@/lib/phone";
import {
  contactFields,
  contactHashes,
  F,
  findDuplicateContacts,
  insertContact,
  phoneInput,
  recordConsents,
} from "./leads";

type Ctx = PolicySubject & { tenantId: string };

/**
 * Property owners (M11): landlords and resale sellers who list a home with the firm. An owner is a
 * contact marked with `owner_since`, so phone and email are encrypted and blind-indexed like every
 * contact, consent is recorded, and DPDP requests find them by phone or email.
 */
export const ownerInput = z.object({
  name: contactFields.shape.name,
  phone: phoneInput,
  email: contactFields.shape.email,
  city: contactFields.shape.city,
});

export const createOwnerInput = ownerInput
  .extend({
    consent: z.object({
      source: z.enum(CONSENT_SOURCES),
      confirmed: z.literal(true, { error: "Confirm the owner agreed to be contacted." }),
    }),
  })
  .superRefine((v, c) => {
    if (!v.phone && !v.email)
      c.addIssue({ code: "custom", path: ["phone"], message: "Add a phone or email." });
  });

/** An owner the subject may see (`owner.read`), or not found. */
export async function getVisibleOwner(tx: Tx, ctx: PolicySubject, ownerId: string) {
  const [c] = await tx
    .select()
    .from(contacts)
    .where(
      and(
        eq(contacts.id, ownerId),
        isNotNull(contacts.ownerSince),
        ownerContactScope(ctx, contacts.id),
      ),
    )
    .limit(1);
  if (!c) throw new NotFoundError();
  return c;
}

/**
 * Adds an owner. When the phone or email already belongs to a contact: an existing owner is
 * returned as a duplicate (the form links to it); a buyer this user can already see becomes an
 * owner too (the same person); anyone else is refused without saying who it is.
 */
export async function createOwner(
  tx: Tx,
  ctx: Ctx,
  actor: AuditActor,
  input: z.output<typeof createOwnerInput>,
): Promise<
  { status: "created" | "linked"; ownerId: string } | { status: "duplicate"; ownerId: string }
> {
  const dupes = await findDuplicateContacts(tx, contactHashes(ctx.tenantId, input));
  if (dupes.length) {
    for (const id of dupes) {
      const [owner] = await tx
        .select({ id: contacts.id })
        .from(contacts)
        .where(and(eq(contacts.id, id), isNotNull(contacts.ownerSince)));
      if (owner) return { status: "duplicate", ownerId: owner.id };
    }
    const [mine] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.id, dupes[0]!), contactScope(ctx, contacts.id)));
    if (!mine)
      throw new ValidationError("This number is already in your firm's records.", {
        phone: ["Already in your firm's records. Ask an admin to link it."],
      });
    await tx.update(contacts).set({ ownerSince: new Date() }).where(eq(contacts.id, mine.id));
    await recordConsents(
      tx,
      ctx.tenantId,
      mine.id,
      ctx.userId,
      {
        source: input.consent.source,
        purposes: ["servicing"],
      },
      { recordedBy: ctx.userId, via: "owner_form" },
    );
    await record(tx, actor, {
      action: "owner.create",
      entityType: "contact",
      entityId: mine.id,
      after: { linkedExistingContact: true, consentSource: input.consent.source },
    });
    return { status: "linked", ownerId: mine.id };
  }
  const id = await insertContact(tx, ctx.tenantId, ctx.userId, {
    name: input.name,
    phone: input.phone,
    altPhone: null,
    email: input.email,
    pan: null,
    aadhaarLast4: null,
    language: null,
    city: input.city,
  });
  await tx.update(contacts).set({ ownerSince: new Date() }).where(eq(contacts.id, id));
  await recordConsents(
    tx,
    ctx.tenantId,
    id,
    ctx.userId,
    { source: input.consent.source, purposes: ["servicing"] },
    { recordedBy: ctx.userId, via: "owner_form" },
  );
  await record(tx, actor, {
    action: "owner.create",
    entityType: "contact",
    entityId: id,
    after: {
      name: input.name,
      phone: input.phone ? maskPhone(input.phone) : null,
      email: input.email ? maskEmail(input.email) : null,
      city: input.city,
      consentSource: input.consent.source,
    },
  });
  return { status: "created", ownerId: id };
}

/** Name and city always; phone and email only when given (blank keeps the stored value). */
export async function updateOwner(
  tx: Tx,
  ctx: Ctx,
  actor: AuditActor,
  ownerId: string,
  input: z.output<typeof ownerInput>,
) {
  const c = await getVisibleOwner(tx, ctx, ownerId);
  if (c.anonymizedAt) throw new ValidationError("This owner was erased.");
  const t = ctx.tenantId;
  const patch: Partial<typeof contacts.$inferInsert> = { name: input.name, city: input.city };
  const before: Record<string, unknown> = { name: c.name, city: c.city };
  const after: Record<string, unknown> = { name: input.name, city: input.city };
  if (input.phone) {
    const old = await decryptOptional(tx, t, F.phone, c.phoneEnc);
    before.phone = old ? maskPhone(old) : null;
    patch.phoneEnc = await encryptField(tx, t, F.phone, input.phone);
    patch.phoneHash = blindIndex(t, "phone", input.phone);
    after.phone = maskPhone(input.phone);
  }
  if (input.email) {
    const old = await decryptOptional(tx, t, F.email, c.emailEnc);
    before.email = old ? maskEmail(old) : null;
    patch.emailEnc = await encryptOptional(tx, t, F.email, input.email);
    patch.emailHash = blindIndex(t, "email", normalizeEmail(input.email));
    after.email = maskEmail(input.email);
  }
  await tx.update(contacts).set(patch).where(eq(contacts.id, c.id));
  await record(tx, actor, {
    action: "owner.update",
    entityType: "contact",
    entityId: c.id,
    ...diff(before, after),
  });
  return { id: c.id };
}

/** Live (not erased) owners; used by pickers. */
export function liveOwners(ctx: PolicySubject) {
  return and(
    isNotNull(contacts.ownerSince),
    isNull(contacts.anonymizedAt),
    ownerContactScope(ctx, contacts.id),
  );
}
