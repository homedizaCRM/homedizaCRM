"use client";
import { Star } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useRun } from "@/components/leads/lead-panels";
import { Alert } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/input";
import { submitVisitRatingAction } from "@/server/actions/visit-rating";
import { BUYER_COMMENT_MAX } from "@/lib/visit-day";
import { cn } from "@/lib/cn";

/** Five big stars and an optional note; one submission per visit. */
export function VisitRatingForm({ token }: { token: string }) {
  const t = useTranslations("visits.rate");
  const { run, pending, error } = useRun();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [sent, setSent] = useState<number | null>(null);
  if (sent)
    return (
      <p
        className="text-brand-900 text-[15px] font-medium"
        role="status"
        data-testid="rating-thanks"
      >
        {t("thanks", { n: sent })}
      </p>
    );
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () =>
            submitVisitRatingAction({
              token,
              rating,
              ...(comment.trim() ? { comment: comment.trim() } : {}),
            }),
          () => setSent(rating),
        );
      }}
    >
      {error ? <Alert tone="error">{error}</Alert> : null}
      <fieldset>
        <legend className="text-ink-soft mb-2 text-[13px] font-medium">{t("stars")}</legend>
        <div className="flex gap-1.5">
          {[1, 2, 3, 4, 5].map((n) => (
            <label
              key={n}
              className="focus-within:ring-brand-600 cursor-pointer rounded-xl p-1 focus-within:ring-2"
            >
              <input
                type="radio"
                name="rating"
                value={n}
                checked={rating === n}
                onChange={() => setRating(n)}
                className="sr-only"
                aria-label={t("star", { n })}
              />
              <Star
                aria-hidden
                className={cn(
                  "size-11 transition-transform duration-200 active:scale-[0.92] motion-reduce:transition-none",
                  n <= rating ? "fill-amber-400 text-amber-500" : "text-ink-muted/50",
                )}
              />
            </label>
          ))}
        </div>
      </fieldset>
      <Field label={t("comment")} htmlFor="rating-comment" hint={t("commentHint")}>
        <Textarea
          id="rating-comment"
          rows={3}
          maxLength={BUYER_COMMENT_MAX}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
      </Field>
      <Button type="submit" size="lg" className="w-full" disabled={pending || !rating}>
        {t("send")}
      </Button>
    </form>
  );
}
