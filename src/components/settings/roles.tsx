"use client";
import { permissionMessageKey } from "@/lib/i18n-keys";
import { RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { resetRolePermissions, setRolePermission } from "@/server/actions/roles";

type Cell = { granted: boolean; isDefault: boolean };
type Group = { key: string; permissions: string[] };

export function RolesMatrix({
  roles: editable,
  groups,
  matrix,
}: {
  roles: string[];
  groups: Group[];
  matrix: Record<string, Record<string, Cell>>;
}) {
  const t = useTranslations("settings.roles");
  const tr = useTranslations("roles");
  const tp = useTranslations("permissions");
  const te = useTranslations("errors");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  type R = Parameters<typeof setRolePermission>[0]["role"];
  type P = Parameters<typeof setRolePermission>[0]["permission"];

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-brand-900 text-xl font-semibold tracking-tight">{t("title")}</h2>
        <p className="text-ink-muted max-w-3xl text-[13px]">{t("body")}</p>
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="surface-solid relative overflow-x-auto rounded-[var(--radius-card)]">
        <table className="w-full min-w-[860px] border-collapse text-[13px]">
          <thead className="sticky top-0 bg-white">
            <tr className="border-line border-b">
              <th
                scope="col"
                className="text-ink-muted px-4 py-3 text-left text-[12px] font-medium tracking-wide uppercase"
              >
                {t("permission")}
              </th>
              {editable.map((r) => (
                <th
                  key={r}
                  scope="col"
                  className="text-ink-soft px-2 py-3 text-center text-[12px] font-medium"
                >
                  <div>{tr(r)}</div>
                  <button
                    type="button"
                    className="text-ink-muted hover:bg-brand-50 hover:text-brand-900 tap-area mt-1 inline-flex h-7 items-center gap-1 rounded-full px-2 text-[11px]"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await resetRolePermissions({ role: r as R });
                        setError(res.ok ? null : te(res.error.code));
                        router.refresh();
                      })
                    }
                    aria-label={t("reset", { role: tr(r) })}
                  >
                    <RotateCcw className="size-3" aria-hidden />
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.key} className="divide-line divide-y">
              <tr className="bg-brand-50/60">
                <th
                  colSpan={editable.length + 1}
                  scope="colgroup"
                  className="text-brand-800 px-4 py-2 text-left text-[12px] font-semibold"
                >
                  {tp(`groups.${g.key}`)}
                </th>
              </tr>
              {g.permissions.map((p) => (
                <tr key={p} className="hover:bg-brand-50/30">
                  <th scope="row" className="text-ink px-4 py-2 text-left font-normal">
                    {tp(permissionMessageKey(p) as never)}
                    <span className="text-ink-muted ml-2 font-mono text-[11px]">{p}</span>
                  </th>
                  {editable.map((r) => {
                    const cell = matrix[r]?.[p] ?? { granted: false, isDefault: true };
                    return (
                      <td key={r} className="px-2 py-2 text-center">
                        <span className="inline-flex flex-col items-center">
                          <Switch
                            checked={cell.granted}
                            disabled={pending || p === "app.access"}
                            aria-label={`${tr(r)}: ${tp(permissionMessageKey(p) as never)}`}
                            onCheckedChange={(v) =>
                              start(async () => {
                                const res = await setRolePermission({
                                  role: r as R,
                                  permission: p as P,
                                  granted: v,
                                });
                                setError(
                                  res.ok
                                    ? null
                                    : res.error.code === "conflict"
                                      ? res.error.message
                                      : te(res.error.code),
                                );
                                router.refresh();
                              })
                            }
                          />
                          {!cell.isDefault ? (
                            <span className="mt-0.5 text-[10px] text-amber-700">
                              {t("changed")}
                            </span>
                          ) : null}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  );
}
