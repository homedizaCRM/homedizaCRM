"use server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { diff, record } from "@/server/audit";
import { privacyNotices, tenantSettings, tenants } from "@/server/db/schema";
import { defineAction } from "@/server/ops/define";
import { NotFoundError, ValidationError } from "@/server/ops/errors";
import { GSTIN, freeText, noAadhaar } from "@/lib/validation";
import { GST_STATE_CODES } from "@/lib/gst";
import { INVOICE_PREFIX } from "@/lib/invoice";

const optional = (s: z.ZodString) => s.optional().or(z.literal("").transform(() => undefined));

export const updateFirmProfile = defineAction({
  name: "settings.updateFirm",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({
    name: z.string().trim().min(2).max(120).pipe(noAadhaar),
    legalName: optional(z.string().trim().max(160)),
    gstin: optional(
      z.string().trim().toUpperCase().regex(GSTIN, "Enter a valid 15-character GSTIN"),
    ),
    stateCode: z.enum(Object.keys(GST_STATE_CODES) as [string, ...string[]]),
    city: z.string().trim().min(2).max(60),
    address: optional(z.string().trim().max(400)),
    reraAgentNumber: optional(z.string().trim().max(60)),
    invoicePrefix: z
      .string()
      .trim()
      .toUpperCase()
      .regex(INVOICE_PREFIX, "Use 1 to 3 letters or digits, e.g. INV.")
      .optional(),
  }),
  probe: () => ({ name: "Hijacked", stateCode: "24", city: "Ahmedabad" }),
  handler: async ({ tx, ctx, input, actor }) => {
    const s = (await tx.select().from(tenantSettings).limit(1))[0];
    const t = (await tx.select().from(tenants).where(eq(tenants.id, ctx.tenantId)).limit(1))[0];
    if (!s || !t) throw new NotFoundError();
    if (input.gstin && input.gstin.slice(0, 2) !== input.stateCode) {
      throw new ValidationError("GSTIN does not match the state.", {
        gstin: ["The first two digits must match the state code."],
      });
    }
    const next = {
      legalName: input.legalName ?? null,
      gstin: input.gstin ?? null,
      stateCode: input.stateCode,
      city: input.city,
      address: input.address ?? null,
      reraAgentNumber: input.reraAgentNumber ?? null,
      invoicePrefix: input.invoicePrefix ?? s.invoicePrefix,
    };
    await tx.update(tenantSettings).set(next).where(eq(tenantSettings.tenantId, ctx.tenantId));
    if (t.name !== input.name)
      await tx.update(tenants).set({ name: input.name }).where(eq(tenants.id, ctx.tenantId));
    const prev = {
      name: t.name,
      legalName: s.legalName,
      gstin: s.gstin,
      stateCode: s.stateCode,
      city: s.city,
      address: s.address,
      reraAgentNumber: s.reraAgentNumber,
      invoicePrefix: s.invoicePrefix,
    };
    await record(tx, actor, {
      action: "settings.update",
      entityType: "tenant_settings",
      entityId: ctx.tenantId,
      ...diff(prev, { name: input.name, ...next }),
    });
    return { ok: true };
  },
});

export const updateSecuritySettings = defineAction({
  name: "settings.updateSecurity",
  auth: "tenant",
  permission: "settings.manage",
  input: z.object({ idleTimeoutMinutes: z.number().int().min(5).max(480) }),
  probe: () => ({ idleTimeoutMinutes: 480 }),
  handler: async ({ tx, ctx, input, actor }) => {
    const s = (await tx.select().from(tenantSettings).limit(1))[0];
    if (!s) throw new NotFoundError();
    await tx
      .update(tenantSettings)
      .set({ idleTimeoutMinutes: input.idleTimeoutMinutes })
      .where(eq(tenantSettings.tenantId, ctx.tenantId));
    await record(tx, actor, {
      action: "settings.update",
      entityType: "tenant_settings",
      entityId: ctx.tenantId,
      ...diff({ idleTimeoutMinutes: s.idleTimeoutMinutes }, input),
    });
    return { ok: true };
  },
});

const months = z.number().int().min(1).max(240);

export const updateRetention = defineAction({
  name: "settings.updateRetention",
  auth: "tenant",
  permission: "privacy.manage",
  input: z.object({
    closedLeadsMonths: months,
    rawInboundPayloadMonths: months,
    callRecordingsMonths: months,
    auditLogMonths: z.number().int().min(12).max(240),
  }),
  probe: () => ({
    closedLeadsMonths: 1,
    rawInboundPayloadMonths: 1,
    callRecordingsMonths: 1,
    auditLogMonths: 12,
  }),
  handler: async ({ tx, ctx, input, actor }) => {
    const s = (await tx.select().from(tenantSettings).limit(1))[0];
    if (!s) throw new NotFoundError();
    await tx
      .update(tenantSettings)
      .set({ retention: input })
      .where(eq(tenantSettings.tenantId, ctx.tenantId));
    await record(tx, actor, {
      action: "settings.retention_update",
      entityType: "tenant_settings",
      entityId: ctx.tenantId,
      ...diff(s.retention, input),
    });
    return { ok: true };
  },
});

export const publishPrivacyNotice = defineAction({
  name: "settings.publishNotice",
  auth: "tenant",
  permission: "privacy.manage",
  input: z.object({ body: freeText(8000).pipe(z.string().min(50, "The notice is too short.")) }),
  probe: () => ({
    body: "Probe notice body that is long enough to pass the minimum length check.",
  }),
  handler: async ({ tx, ctx, input, actor }) => {
    const last = (
      await tx
        .select({ version: privacyNotices.version })
        .from(privacyNotices)
        .orderBy(desc(privacyNotices.version))
        .limit(1)
    )[0];
    const version = (last?.version ?? 0) + 1;
    const [row] = await tx
      .insert(privacyNotices)
      .values({
        tenantId: ctx.tenantId,
        version,
        body: input.body,
        publishedAt: new Date(),
        createdBy: ctx.userId,
      })
      .returning({ id: privacyNotices.id });
    await record(tx, actor, {
      action: "privacy.notice_publish",
      entityType: "privacy_notice",
      entityId: row?.id,
      after: { version },
    });
    return { version };
  },
});
