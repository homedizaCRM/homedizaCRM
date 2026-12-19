"use client";
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Input, Select } from "@/components/ui/input";

export function BookingSearch({
  q,
  stage,
  stages,
}: {
  q: string;
  stage: string;
  stages: string[];
}) {
  const t = useTranslations("bookings");
  const router = useRouter();
  const [text, setText] = useState(q);
  const go = (next: { q?: string; stage?: string }) => {
    const sp = new URLSearchParams();
    const m = { q: text, stage, ...next };
    if (m.q) sp.set("q", m.q);
    if (m.stage) sp.set("stage", m.stage);
    router.push(`/bookings${sp.size ? `?${sp.toString()}` : ""}`);
  };
  return (
    <div className="mb-4 flex flex-wrap gap-2">
      <form
        className="relative min-w-56 flex-1"
        onSubmit={(e) => {
          e.preventDefault();
          go({ q: text });
        }}
      >
        <Search
          className="text-ink-muted pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
          aria-hidden
        />
        <Input
          aria-label={t("filters.search")}
          placeholder={t("filters.search")}
          className="pl-9"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </form>
      <Select
        className="sm:w-auto sm:min-w-40"
        aria-label={t("col.stage")}
        value={stage}
        onChange={(e) => go({ stage: e.target.value })}
      >
        <option value="">{t("filters.active")}</option>
        {stages.map((s) => (
          <option key={s} value={s}>
            {t(`stage.${s}`)}
          </option>
        ))}
      </Select>
    </div>
  );
}
