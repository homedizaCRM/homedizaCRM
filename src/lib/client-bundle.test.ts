import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Keeps zod out of the browser download. Screens ("use client") may use plain lists and rules from
 * src/lib, but a value import that reaches a module importing zod pulls the whole library (about
 * 30 KB compressed) into every page that loads that screen. Server action modules are fine:
 * the browser only gets a reference to them. Type-only imports are erased and never count.
 */
const SRC = join(process.cwd(), "src");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith("@/")
    ? join(SRC, spec.slice(2))
    : spec.startsWith(".")
      ? join(dirname(from), spec)
      : null;
  if (!base) return null;
  for (const c of [`${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")])
    if (existsSync(c)) return c;
  return null;
}

/** Value imports and re-exports of a file (skips `import type` and `export type`). */
function valueImports(src: string): string[] {
  const out: string[] = [];
  const re = /(?:^|\n)\s*(import|export)\s+(type\s+)?([^;]*?)\s+from\s+"([^"]+)"/g;
  for (const m of src.matchAll(re)) {
    if (m[2]) continue;
    const what = m[3] ?? "";
    // `import { type A, type B } from` is type-only too.
    const names = /^\{([^}]*)\}$/.exec(what.trim())?.[1];
    if (names && names.split(",").every((n) => !n.trim() || n.trim().startsWith("type "))) continue;
    out.push(m[4] ?? "");
  }
  for (const m of src.matchAll(/(?:^|\n)\s*import\s+"([^"]+)"/g)) out.push(m[1] ?? "");
  return out;
}

describe("browser download", () => {
  it("no client screen imports a module that uses zod", () => {
    const all = files(SRC).filter((f) => !/\.test\.tsx?$/.test(f));
    const text = new Map(all.map((f) => [f, readFileSync(f, "utf8")]));
    // Server action modules: the browser only gets a reference to them.
    const SERVER = ["use", "server"].join(" ");
    const isServerAction = (f: string) => (text.get(f) ?? "").trimStart().startsWith(`"${SERVER}"`);
    const offenders: string[] = [];
    for (const start of all.filter((f) => /^\s*["']use client["']/.test(text.get(f) ?? ""))) {
      const seen = new Set<string>();
      const stack: { file: string; path: string[] }[] = [{ file: start, path: [] }];
      while (stack.length) {
        const { file, path } = stack.pop()!;
        if (seen.has(file)) continue;
        seen.add(file);
        for (const spec of valueImports(text.get(file) ?? "")) {
          if (spec === "zod" || spec.startsWith("zod/")) {
            offenders.push([start, ...path, file].map((f) => relative(SRC, f)).join(" → "));
            continue;
          }
          const next = resolve(file, spec);
          if (next && text.has(next) && !isServerAction(next))
            stack.push({ file: next, path: file === start ? [] : [...path, file] });
        }
      }
    }
    expect([...new Set(offenders)]).toEqual([]);
  });
});

describe("plain copies of schema defaults", () => {
  it("the empty campaign audience matches the schema's defaults", async () => {
    const { audienceSchema } = await import("./campaigns");
    const { EMPTY_AUDIENCE } = await import("./campaign-options");
    expect(EMPTY_AUDIENCE).toEqual(audienceSchema.parse({}));
  });
});
