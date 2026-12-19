import "server-only";
import { z } from "zod";
import { env } from "@/server/env";
import { getRequestMeta, getTenantContext, getUserContext } from "@/server/context";
import { withTenant } from "@/server/db/client";
import { assert, type Permission } from "@/server/policy";
import { consume, type Limit } from "@/server/ratelimit";
import { actorOf } from "./define";
import {
  isKnownError,
  toActionError,
  ForbiddenError,
  UnauthorizedError,
  ValidationError,
  ReadOnlyError,
} from "./errors";
import { register, type Probe } from "./registry";
import type { TenantContext, UserContext, RequestMeta } from "@/server/context";
import type { Tx } from "@/server/db/client";
import type { AuditActor } from "@/server/audit";

type Handler = (
  req: Request,
  routeCtx: { params: Promise<Record<string, string | string[]>> },
) => Promise<Response>;

const STATUS: Record<string, number> = {
  unauthorized: 401,
  mfa_required: 401,
  no_tenant: 403,
  forbidden: 403,
  not_found: 404,
  validation: 400,
  conflict: 409,
  rate_limited: 429,
  read_only: 402,
  internal: 500,
};

/** Mutating requests must come from our own origin (CSRF defence for route handlers). */
export function checkOrigin(req: Request) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
  const origin = req.headers.get("origin");
  const allowed = new URL(env().APP_URL).origin;
  if (origin !== allowed) throw new ForbiddenError("origin");
}

type RouteCommon<S extends z.ZodType> = {
  name: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  input: S;
  rateLimit?: Limit;
  /** Webhooks verify their own signatures and skip the Origin check. */
  skipOriginCheck?: boolean;
  /** Leave the body unread so the handler can verify a signature over the raw bytes. */
  rawBody?: boolean;
} & ({ probe: Probe<z.input<S>> } | { probe: null; probeExemptReason: string });

type RouteDef<S extends z.ZodType> =
  | (RouteCommon<S> & {
      auth: "tenant";
      permission: Permission;
      handler: (a: {
        input: z.output<S>;
        ctx: TenantContext;
        tx: Tx;
        actor: AuditActor;
        req: Request;
      }) => Promise<Response>;
    })
  | (RouteCommon<S> & {
      auth: "user";
      handler: (a: { input: z.output<S>; ctx: UserContext; req: Request }) => Promise<Response>;
    })
  | (RouteCommon<S> & {
      auth: "public";
      handler: (a: { input: z.output<S>; meta: RequestMeta; req: Request }) => Promise<Response>;
    });

async function readInput(req: Request, params: Record<string, string | string[]>, rawBody = false) {
  const url = new URL(req.url);
  const query = Object.fromEntries(url.searchParams.entries());
  let body: unknown = {};
  if (
    !rawBody &&
    !["GET", "HEAD"].includes(req.method) &&
    req.headers.get("content-type")?.includes("application/json")
  ) {
    body = await req.json().catch(() => {
      throw new ValidationError("Invalid JSON body");
    });
  }
  return { ...query, ...params, ...(typeof body === "object" && body ? body : {}) };
}

async function run<S extends z.ZodType>(
  def: RouteDef<S>,
  req: Request,
  raw: unknown,
  ctx: TenantContext | UserContext | null,
  meta: RequestMeta,
) {
  const parseIn = () => {
    const r = def.input.safeParse(raw);
    if (!r.success) throw new ValidationError("Invalid request");
    return r.data;
  };
  switch (def.auth) {
    case "tenant": {
      if (!ctx || ctx.kind !== "tenant") throw new UnauthorizedError();
      assert(ctx, def.permission);
      // Plan ended (after grace): downloads and exports (GET) still work; changes do not.
      if (ctx.billing.readOnly && def.method !== "GET") throw new ReadOnlyError();
      if (def.rateLimit) await consume(`route:${def.name}:${ctx.userId}`, def.rateLimit);
      const input = parseIn();
      return withTenant({ tenantId: ctx.tenantId, userId: ctx.userId }, (tx) =>
        def.handler({ input, ctx, tx, actor: actorOf(ctx), req }),
      );
    }
    case "user": {
      if (!ctx || ctx.kind !== "user") throw new UnauthorizedError();
      if (def.rateLimit) await consume(`route:${def.name}:${ctx.userId}`, def.rateLimit);
      return def.handler({ input: parseIn(), ctx, req });
    }
    case "public": {
      if (def.rateLimit) await consume(`route:${def.name}:${meta.ip ?? "unknown"}`, def.rateLimit);
      return def.handler({ input: parseIn(), meta, req });
    }
  }
}

/** A route handler. Use as: `export const GET = defineRoute({...})`. */
export function defineRoute<S extends z.ZodType>(def: RouteDef<S>): Handler {
  register({
    name: def.name,
    kind: "route",
    auth: def.auth,
    permission: def.auth === "tenant" ? def.permission : null,
    input: def.input,
    probe: def.probe as Probe<unknown> | null,
    probeExemptReason: "probeExemptReason" in def ? def.probeExemptReason : undefined,
    invoke: async (ctx, input) => {
      const req = new Request(`${env().APP_URL}/__probe/${def.name}`, { method: def.method });
      const meta = ctx
        ? { ip: ctx.ip, userAgent: ctx.userAgent, requestId: ctx.requestId }
        : { ip: "127.0.0.1", userAgent: "test", requestId: "test" };
      const res = await run(def, req, input, ctx, meta);
      return res.headers.get("content-type")?.includes("json") ? res.json() : res.text();
    },
  });
  return async (req, routeCtx) => {
    try {
      if (!def.skipOriginCheck) checkOrigin(req);
      const meta = await getRequestMeta();
      const ctx =
        def.auth === "tenant"
          ? await getTenantContext()
          : def.auth === "user"
            ? await getUserContext()
            : null;
      const raw = await readInput(req, await routeCtx.params, def.rawBody);
      return await run(def, req, raw, ctx, meta);
    } catch (e) {
      if (!isKnownError(e)) console.error(`[route ${def.name}]`, e);
      const err = toActionError(e);
      return Response.json(
        { error: { code: err.code, message: err.message } },
        { status: STATUS[err.code] ?? 500 },
      );
    }
  };
}

/**
 * Third-party route handlers (Better Auth). Registered so coverage checks see them; they cannot be
 * probed because they never touch tenant tables (the auth role has no grants on them, which the
 * catalogue test proves).
 */
export function defineExternalRoute<
  H extends Record<string, Handler | ((req: Request) => Promise<Response>)>,
>(name: string, reason: string, handlers: H): H {
  register({
    name,
    kind: "route",
    auth: "public",
    permission: null,
    input: z.unknown(),
    probe: null,
    probeExemptReason: reason,
    invoke: async () => {
      throw new Error(`external route ${name}: ${reason}`);
    },
  });
  return handlers;
}
