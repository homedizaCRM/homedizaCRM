"use client";
import { Building2, CornerDownLeft, Search } from "lucide-react";
import { Dialog as D } from "radix-ui";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { commandSearch } from "@/server/actions/search";
import { cn } from "@/lib/cn";

type Result = {
  type: "project" | "lead";
  id: string;
  title: string;
  subtitle: string;
  href: string;
};

export function useCommandPalette() {
  const [isOpen, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return { isOpen, setOpen, open: useCallback(() => setOpen(true), []) };
}

export function CommandPalette({ state }: { state: ReturnType<typeof useCommandPalette> }) {
  const t = useTranslations("search");
  const router = useRouter();
  const [q, setQ] = useState("");
  const [found, setResults] = useState<Result[]>([]);
  // An empty query shows nothing; derived rather than reset inside the effect.
  const results = q.trim() ? found : [];
  const [active, setActive] = useState(0);
  const [pending, start] = useTransition();
  const seq = useRef(0);

  useEffect(() => {
    const query = q.trim();
    if (!query) return;
    const n = ++seq.current;
    const id = setTimeout(() => {
      start(async () => {
        const res = await commandSearch({ q: query });
        if (n === seq.current) {
          setResults(res.ok ? res.data : []);
          setActive(0);
        }
      });
    }, 150);
    return () => clearTimeout(id);
  }, [q]);

  const go = (r: Result) => {
    state.setOpen(false);
    setQ("");
    router.push(r.href);
  };

  return (
    <D.Root open={state.isOpen} onOpenChange={state.setOpen}>
      <D.Portal>
        <D.Overlay className="bg-brand-950/40 fixed inset-0 z-40 backdrop-blur-[2px]" />
        <D.Content className="glass-shine text-ink fixed top-[12vh] left-1/2 z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 rounded-[var(--radius-card)] p-2 focus:outline-none">
          <D.Title className="sr-only">{t("open")}</D.Title>
          <D.Description className="sr-only">{t("placeholder")}</D.Description>
          <div className="glass-inset flex items-center gap-2 rounded-[16px] px-3">
            <Search className="text-ink-muted size-4" aria-hidden />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, results.length - 1));
                if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
                if (e.key === "Enter" && results[active]) go(results[active]);
              }}
              placeholder={t("placeholder")}
              aria-label={t("placeholder")}
              role="combobox"
              aria-expanded={results.length > 0}
              aria-controls="cmdk-results"
              className="placeholder:text-ink-muted h-12 flex-1 bg-transparent text-[15px] outline-none"
            />
            {pending ? (
              <span
                className="border-brand-600 size-4 animate-spin rounded-full border-2 border-r-transparent"
                aria-hidden
              />
            ) : null}
          </div>
          <ul id="cmdk-results" role="listbox" className="mt-2 max-h-80 overflow-y-auto">
            {results.map((r, i) => (
              <li key={r.id} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(r)}
                  className={cn(
                    "flex min-h-12 w-full items-center gap-3 rounded-[14px] px-3 text-left",
                    i === active ? "bg-brand-50 text-brand-900" : "",
                  )}
                >
                  <span className="bg-brand-100 text-brand-800 inline-flex size-8 items-center justify-center rounded-full">
                    <Building2 className="size-4" aria-hidden />
                  </span>
                  <span className="flex-1">
                    <span className="block text-[14px] font-medium">{r.title}</span>
                    <span className="text-ink-muted block text-[12px]">
                      {t(`types.${r.type}`)} · {r.subtitle}
                    </span>
                  </span>
                  {i === active ? (
                    <CornerDownLeft className="text-ink-muted size-4" aria-hidden />
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
          {q.trim() && !pending && results.length === 0 ? (
            <p className="text-ink-muted px-3 py-6 text-center text-[14px]">{t("empty")}</p>
          ) : null}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
