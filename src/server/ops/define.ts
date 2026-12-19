import "server-only";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { type z } from "zod";
import type { AuditActor } from "@/server/audit";
import {
  getRequestMeta,
  getTenantContext,
  getUserContext,
  type RequestMeta,
  type TenantContext,
  type UserContext,
} from "@/server/context";
import { withTenant, type Tx } from "@/server/db/client";
import { assert, type Permission } from "@/server/policy";
import { consume, type Limit } from "@/server/ratelimit";
import {
  isKnownError,
  toActionError,
  UnauthorizedError,
  ReadOnlyError,
  ValidationError,
  type ActionResult,
} from "./errors";
import { register, type OpAuth, type Probe, type RegisteredOp } from "./registry";

/**
 * Every server action, page query and route handler is declared through these helpers.
 * The wrapper, not the handler, does: session -> tenant context -> policy check -> rate limit ->
 * Zod validation -> transaction bound to the tenant (RLS). Each op is registered so the tenant
 * isolation test can call it with another tenant's ids.
 */

type TenantArgs<I> = { tx: Tx; ctx: TenantContext; input: I; actor: AuditActor };
type UserArgs<I> = { ctx: UserContext; input: I };
type PublicArgs<I> = { input: I; meta: RequestMeta };

type Common<S extends z.ZodType> = {
  name: string;
  input: S;
  rateLimit?: Limit & { by?: "user" | "ip" };
  /** Actions only: set for reads (search) so a successful call doesn't refresh the screen. */
  readOnly?: boolean;
  /**
   * Actions only: still allowed when the firm's plan is read-only (paying, data-protection
   * requests, marking notifications read). Everything else that changes data is refused.
   */
  allowWhenReadOnly?: boolean;
} & ({ probe: Probe<z.input<S>> } | { probe: null; probeExemptReason: string });

export type TenantOpDef<S extends z.ZodType, O> = Common<S> & {
  auth: "tenant";
  permission: Permission;
  handler: (a: TenantArgs<z.output<S>>) => Promise<O>;
};
export type UserOpDef<S extends z.ZodType, O> = Common<S> & {
  auth: "user";
  /** Allow before the session has passed TOTP (only for the 2FA screens themselves). */
  allowPendingMfa?: boolean;
  handler: (a: UserArgs<z.output<S>>) => Promise<O>;
};
export type PublicOpDef<S extends z.ZodType, O> = Common<S> & {
  auth: "public";
  handler: (a: PublicArgs<z.output<S>>) => Promise<O>;
};
export type OpDef<S extends z.ZodType, O> = TenantOpDef<S, O> | UserOpDef<S, O> | PublicOpDef<S, O>;

export function actorOf(ctx: TenantContext): AuditActor {
  return {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    kind: "user",
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    deviceId: ctx.sessionId,
    requestId: ctx.requestId,
  };
}

function fieldErrors(err: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of err.issues) {
    const key = issue.path.join(".") || "_";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

function parse<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const r = schema.safeParse(raw);
  if (!r.success)
    throw new ValidationError("Please check the highlighted fields.", fieldErrors(r.error));
  return r.data;
}

async function resolveCtx(
  def: OpDef<z.ZodType, unknown>,
): Promise<TenantContext | UserContext | null> {
  if (def.auth === "tenant") return getTenantContext();
  if (def.auth === "user") return getUserContext({ allowPendingMfa: def.allowPendingMfa ?? false });
  return null;
}

/** Core execution with an explicit context. Used by the request path and by tests. */
async function execute<S extends z.ZodType, O>(
  def: OpDef<S, O>,
  ctx: TenantContext | UserContext | null,
  raw: unknown,
  meta?: RequestMeta,
  kind: RegisteredOp["kind"] = "query",
): Promise<O> {
  switch (def.auth) {
    case "tenant": {
      if (!ctx || ctx.kind !== "tenant") throw new UnauthorizedError();
      assert(ctx, def.permission);
      // Plan ended (after grace): reads and exports still work; changes wait until it is paid.
      if (kind === "action" && ctx.billing.readOnly && !def.readOnly && !def.allowWhenReadOnly)
        throw new ReadOnlyError();
      if (def.rateLimit)
        await consume(
          `op:${def.name}:${def.rateLimit.by === "ip" ? ctx.ip : ctx.userId}`,
          def.rateLimit,
        );
      const input = parse(def.input, raw);
      return withTenant({ tenantId: ctx.tenantId, userId: ctx.userId }, (tx) =>
        def.handler({ tx, ctx, input, actor: actorOf(ctx) }),
      );
    }
    case "user": {
      if (!ctx || ctx.kind !== "user") throw new UnauthorizedError();
      if (def.rateLimit)
        await consume(
          `op:${def.name}:${def.rateLimit.by === "ip" ? ctx.ip : ctx.userId}`,
          def.rateLimit,
        );
      const input = parse(def.input, raw);
      return def.handler({ ctx, input });
    }
    case "public": {
      const m = meta ?? (await getRequestMeta());
      if (def.rateLimit) await consume(`op:${def.name}:${m.ip ?? "unknown"}`, def.rateLimit);
      const input = parse(def.input, raw);
      return def.handler({ input, meta: m });
    }
  }
}

function registerDef(kind: RegisteredOp["kind"], def: OpDef<z.ZodType, unknown>) {
  register({
    name: def.name,
    kind,
    auth: def.auth as OpAuth,
    permission: def.auth === "tenant" ? def.permission : null,
    input: def.input,
    probe: def.probe as Probe<unknown> | null,
    probeExemptReason: "probeExemptReason" in def ? def.probeExemptReason : undefined,
    invoke: (ctx, input) =>
      execute(
        def,
        ctx,
        input,
        ctx
          ? { ip: ctx.ip, userAgent: ctx.userAgent, requestId: ctx.requestId }
          : { ip: "127.0.0.1", userAgent: "test", requestId: "test" },
        kind,
      ),
  });
}

/** A server action. Returns a result object; never throws known errors to the client. */
export function defineAction<S extends z.ZodType, O>(def: OpDef<S, O>) {
  registerDef("action", def as OpDef<z.ZodType, unknown>);
  return async (raw: z.input<S>): Promise<ActionResult<O>> => {
    try {
      const ctx = await resolveCtx(def as OpDef<z.ZodType, unknown>);
      const data = await execute(def, ctx, raw, undefined, "action");
      // A change was saved: drop every screen the browser remembers (see staleTimes in
      // next.config.ts) and send the refreshed current screen back with this response.
      if (!def.readOnly) revalidatePath("/", "layout");
      return { ok: true, data };
    } catch (e) {
      unstable_rethrow(e);
      if (!isKnownError(e)) console.error(`[action ${def.name}]`, e);
      return { ok: false, error: toActionError(e) };
    }
  };
}

/** A read used by server components. Throws known errors; pages map them with `load()`. */
export function defineQuery<S extends z.ZodType, O>(def: OpDef<S, O>) {
  registerDef("query", def as OpDef<z.ZodType, unknown>);
  return {
    name: def.name,
    run: async (raw: z.input<S>): Promise<O> =>
      execute(def, await resolveCtx(def as OpDef<z.ZodType, unknown>), raw),
  };
}

export type Query<I, O> = { name: string; run: (raw: I) => Promise<O> };
