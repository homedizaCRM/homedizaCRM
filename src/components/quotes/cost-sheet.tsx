import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { formatINRFull } from "@/lib/format";
import { costSheetLines } from "@/lib/quote-math";
import type { QuoteBreakdown } from "@/lib/quotes";

/** A cost sheet table: every line, then the all-in total. */
export function CostSheet({ b, className }: { b: QuoteBreakdown; className?: string }) {
  const t = useTranslations("quotes");
  const { lines, total } = costSheetLines(b, (k, v) => t(k, v));
  return (
    <div className={cn("glass-inset rounded-2xl p-4", className)} data-testid="cost-sheet">
      <table className="w-full text-[14px]">
        <caption className="sr-only">{t("sheetCaption")}</caption>
        <tbody>
          {lines.map((l, i) => (
            <tr
              key={i}
              className={cn(
                "border-line/70 border-b last:border-0",
                l.strong && "text-brand-900 font-semibold",
              )}
            >
              <th scope="row" className="py-2 pr-3 text-left font-normal">
                <span className={cn(l.strong && "font-semibold")}>{l.label}</span>
                {l.note ? <span className="text-ink-muted block text-[12px]">{l.note}</span> : null}
              </th>
              <td
                className={cn(
                  "py-2 text-right whitespace-nowrap tabular-nums",
                  l.minus && "text-emerald-700",
                )}
              >
                {l.minus ? "− " : ""}
                {formatINRFull(l.amount)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="text-brand-900 pt-3 text-left text-[15px] font-semibold">
              {t("lines.total")}
            </th>
            <td
              className="text-price pt-3 text-right text-[22px] font-semibold whitespace-nowrap tabular-nums"
              data-testid="quote-total"
            >
              {formatINRFull(total)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
