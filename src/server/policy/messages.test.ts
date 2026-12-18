import { describe, expect, it } from "vitest";
import messages from "../../../messages/en.json";
import { PERMISSION_GROUPS, PERMISSIONS, ROLES } from "./permissions";
import { permissionMessageKey } from "@/lib/i18n-keys";

describe("messages/en.json", () => {
  it("names every permission, permission group and role", () => {
    const perms = messages.permissions as Record<string, unknown>;
    for (const p of PERMISSIONS)
      expect(perms[permissionMessageKey(p)], p).toEqual(expect.any(String));
    for (const g of PERMISSION_GROUPS)
      expect((messages.permissions.groups as Record<string, string>)[g.key], g.key).toEqual(
        expect.any(String),
      );
    for (const r of ROLES)
      expect((messages.roles as Record<string, unknown>)[r], r).toEqual(expect.any(String));
  });

  it("has no dotted keys (next-intl reads dots as nesting)", () => {
    const walk = (o: unknown, path: string) => {
      if (o && typeof o === "object")
        for (const [k, v] of Object.entries(o)) {
          expect(k.includes("."), `${path}${k}`).toBe(false);
          walk(v, `${path}${k}.`);
        }
    };
    walk(messages, "");
  });
});
