"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";

/**
 * Tab rows on phones scroll sideways, so the open tab (e.g. Settings → Audit log) can sit off
 * screen. After every navigation, scroll each sideways-scrolling row so its current tab shows.
 * Pages stream in after the loading skeleton, so it also watches <main> for a short while. Each
 * row is moved at most once per navigation (never fighting the user's own scrolling), only the
 * row scrolls (never the page), and it jumps without animation.
 */
export function ActiveTabScroller() {
  const pathname = usePathname();
  const search = useSearchParams();
  const key = `${pathname}?${search.toString()}`;
  useEffect(() => {
    const main = document.querySelector("main");
    if (!main) return;
    const done = new WeakSet<Element>();
    const reveal = () => {
      for (const row of Array.from(main.querySelectorAll<HTMLElement>(".overflow-x-auto"))) {
        if (done.has(row) || row.scrollWidth <= row.clientWidth + 1) continue;
        const cur = row.querySelector<HTMLElement>('[aria-current="page"], [aria-selected="true"]');
        if (!cur) continue;
        done.add(row);
        const r = row.getBoundingClientRect();
        const c = cur.getBoundingClientRect();
        if (c.left >= r.left && c.right <= r.right) continue;
        row.scrollLeft += c.left - r.left - (r.width - c.width) / 2;
      }
    };
    const frame = requestAnimationFrame(reveal);
    const watch = new MutationObserver(reveal);
    watch.observe(main, { childList: true, subtree: true });
    const stop = setTimeout(() => watch.disconnect(), 3000);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(stop);
      watch.disconnect();
    };
  }, [key]);
  return null;
}
