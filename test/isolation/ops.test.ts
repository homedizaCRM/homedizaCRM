/**
 * Layer 3: every registered server action, page query and route handler, called as tenant A's
 * owner (every permission) with tenant B's ids. Nothing of B may come back and no row of B may
 * change. A coverage check fails if any action, query or route is not registered.
 */
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "@/server/actions";
import "@/server/queries";
import { closePools } from "@/server/db/client";
import { registry, type RegisteredOp } from "@/server/ops/registry";
import { asAdmin } from "../helpers";
import { getWorld } from "./world";
import type { TenantWorld } from "./fixtures";

let a: TenantWorld;
let b: TenantWorld;

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

const routeFiles = async () => (await walk("src/app")).filter((f) => /[/\\]route\.ts$/.test(f));

beforeAll(async () => {
  for (const f of await routeFiles()) await import(path.resolve(f));
  ({ a, b } = await getWorld());
});
afterAll(closePools);

/** Fingerprint of everything that belongs to B: every tenant row plus B users' identity rows. */
async function snapshotB(): Promise<string> {
  return asAdmin(async (c) => {
    const tables = (
      await c.query<{ relname: string }>(`
        SELECT cl.relname FROM pg_class cl JOIN pg_namespace n ON n.oid = cl.relnamespace
        WHERE n.nspname = 'public' AND cl.relkind = 'r'
          AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = cl.oid AND a.attname = 'tenant_id') ORDER BY 1`)
    ).rows.map((r) => r.relname);
    const parts: string[] = [];
    for (const t of tables) {
      const r = await c.query(
        `SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS h FROM "${t}" x WHERE tenant_id = $1`,
        [b.tenantId],
      );
      parts.push(`${t}:${r.rows[0].h}`);
    }
    const ids = [b.ownerUserId, b.agentUserId];
    for (const [t, col] of [
      ["tenants", "id"],
      ["users", "id"],
      ["auth_sessions", "user_id"],
      ["user_mfa", "user_id"],
    ] as const) {
      const v = t === "tenants" ? [b.tenantId] : ids;
      const r = await c.query(
        `SELECT md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS h FROM "${t}" x WHERE "${col}" = ANY($1::uuid[])`,
        [v],
      );
      parts.push(`${t}:${r.rows[0].h}`);
    }
    return parts.join("\n");
  });
}

function bSecrets(): string[] {
  return [
    b.tenantId,
    b.ownerUserId,
    b.agentUserId,
    b.membershipId,
    b.teamId,
    b.inviteId,
    b.developerId,
    b.projectId,
    b.noticeId,
    b.auditEventId,
    b.pipelineId,
    b.stageId,
    b.contactId,
    b.leadId,
    b.leadId2,
    b.noteId,
    b.attachmentId,
    b.consentId,
    b.importId,
    b.sourceId,
    b.inboundId,
    b.ruleId,
    b.notificationId,
    b.taskId,
    b.visitId,
    b.templateId,
    b.messageId,
    b.callId,
    b.smartListId,
    b.towerId,
    b.unitId,
    b.priceSheetId,
    b.mediaId,
    b.shareId,
    b.shareToken,
    b.buyerLinkToken,
    b.inventoryShareToken,
    b.sourceToken,
    b.marker,
    b.ownerEmail,
  ];
}

function inputsFor(op: RegisteredOp): unknown[] {
  if (!op.probe) return [];
  const v = op.probe(b);
  if (v === null || v === undefined) return [];
  return Array.isArray(v) ? v : [v];
}

describe("coverage", () => {
  it("every route file uses defineRoute or defineExternalRoute", async () => {
    const bad: string[] = [];
    for (const f of await routeFiles()) {
      const src = await readFile(f, "utf8");
      if (!/define(External)?Route\(/.test(src)) bad.push(f);
      if (/export\s+(async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)/.test(src))
        bad.push(`${f} (raw handler export)`);
    }
    expect(bad).toEqual([]);
  });

  it('every "use server" file lives in src/server/actions, exports only defineAction() and is in the barrel', async () => {
    const barrel = await readFile("src/server/actions/index.ts", "utf8");
    const bad: string[] = [];
    for (const f of (await walk("src")).filter((x) => /\.(ts|tsx)$/.test(x))) {
      const src = await readFile(f, "utf8");
      if (!/["']use server["']/.test(src) || f.endsWith(path.join("actions", "index.ts"))) continue;
      if (!f.includes(path.join("src", "server", "actions"))) {
        bad.push(`${f}: "use server" outside src/server/actions`);
        continue;
      }
      if (!/^["']use server["'];/.test(src.trimStart())) bad.push(`${f}: inline "use server"`);
      for (const m of src.matchAll(/^export\s+(?!type\b|interface\b)(.*)$/gm)) {
        if (!/^const\s+\w+\s*=\s*defineAction\(/.test(m[1]!))
          bad.push(`${f}: export not via defineAction: ${m[1]}`);
      }
      const base = path.basename(f, ".ts");
      if (!barrel.includes(`"./${base}"`)) bad.push(`${f}: missing from actions/index.ts`);
    }
    expect(bad).toEqual([]);
  });

  it("every query module is in the queries barrel", async () => {
    const barrel = await readFile("src/server/queries/index.ts", "utf8");
    const files = (await readdir("src/server/queries")).filter(
      (f) => f.endsWith(".ts") && f !== "index.ts" && !f.endsWith(".test.ts"),
    );
    expect(files.filter((f) => !barrel.includes(`"./${f.replace(/\.ts$/, "")}"`))).toEqual([]);
  });

  it("every op has a probe or a documented exemption", () => {
    expect(registry.size).toBeGreaterThan(20);
    const missing = [...registry.values()]
      .filter((op) => !op.probe && !op.probeExemptReason)
      .map((op) => op.name);
    expect(missing).toEqual([]);
  });
});

describe("tenant A cannot reach tenant B through any operation", () => {
  it("probes pass input validation (so they reach the handler)", () => {
    const invalid: string[] = [];
    for (const op of registry.values()) {
      for (const input of inputsFor(op)) {
        const r = op.input.safeParse(input);
        if (!r.success)
          invalid.push(
            `${op.name}: ${r.error.issues.map((i) => i.path.join(".") + " " + i.message).join("; ")}`,
          );
      }
    }
    expect(invalid).toEqual([]);
  });

  const ops = () => [...registry.values()].filter((op) => op.probe);

  // Every probe snapshots all of B before and after, so this grows with each new operation; the
  // limit is raised for time only, every probe still runs and is checked.
  it("runs every probe without leaking or changing B", { timeout: 120_000 }, async () => {
    const report: string[] = [];
    const secrets = bSecrets();
    for (const op of ops()) {
      for (const input of inputsFor(op)) {
        const before = await snapshotB();
        const ctx = op.auth === "tenant" ? a.ownerCtx : op.auth === "user" ? a.ownerUserCtx : null;
        let out: unknown;
        try {
          out = await op.invoke(ctx, input);
        } catch (e) {
          const code = (e as { code?: string }).code;
          if (!code) report.push(`${op.name}: unexpected error ${(e as Error).message}`);
          out = { error: code };
        }
        const text =
          JSON.stringify(out, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)) ?? "";
        for (const s of secrets)
          if (text.includes(s)) report.push(`${op.name}: response contains B data (${s})`);
        if (process.env.ISOLATION_DEBUG) console.log("PROBE", op.kind, op.name, text.slice(0, 120));
        const after = await snapshotB();
        if (after !== before) report.push(`${op.name}: changed B's rows`);
      }
    }
    expect(report).toEqual([]);
  });

  it("sanity: the same queries do return A's own data", async () => {
    const members = registry.get("members.list")!;
    const out = JSON.stringify(await members.invoke(a.ownerCtx, {}));
    expect(out).toContain(a.ownerUserId);
    const project = registry.get("inventory.project")!;
    const p = JSON.stringify(
      await project.invoke(a.ownerCtx, { id: a.projectId }),
      (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v),
    );
    expect(p).toContain("Alpha Heights");
    expect(p).toContain(a.unitId);
  });
});
