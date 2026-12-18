"use client";
import { Phone } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

/**
 * Shows a phone number as the server sent it: full (98765 43210) or masked (98XXXXXX21).
 * The full number never reaches the browser for masked roles; calling goes through onCall,
 * which asks the server to bridge the call (telephony arrives in M4).
 */
export function MaskedPhone({
  display,
  masked,
  onCall,
}: {
  display: string;
  masked: boolean;
  onCall?: () => void;
}) {
  const t = useTranslations("phone");
  return (
    <span className="inline-flex items-center gap-2">
      <span
        className="text-ink font-medium tabular-nums"
        aria-label={masked ? t("maskedLabel", { number: display }) : display}
      >
        {display}
      </span>
      {onCall ? (
        <Button size="sm" variant="secondary" onClick={onCall} aria-label={t("call")}>
          <Phone aria-hidden /> {t("call")}
        </Button>
      ) : null}
    </span>
  );
}
