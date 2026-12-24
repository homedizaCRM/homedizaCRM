/**
 * M28 booking papers: shared by the server and the screens.
 *
 * From a booking the firm makes a booking form or an allotment letter. Its wording comes from the
 * firm's template (or the built-in one), with {{placeholders}} filled from the booking. A paper is
 * a snapshot: once made, a later change to the booking or the template does not rewrite it.
 *
 * Phone, email and PAN are never placeholders: papers are shown to staff without the reveal
 * permission, and kept as JSON, so they hold no personal data beyond the buyer's name.
 */
import { z } from "zod";
import { freeText } from "./validation";
import {
  PAPER_KINDS,
  TEMPLATE_MIN,
  TEMPLATE_MAX,
  unknownPlaceholders,
} from "./booking-paper-options";

export * from "./booking-paper-options";

export const paperTemplateInput = z.object({
  kind: z.enum(PAPER_KINDS),
  body: freeText(TEMPLATE_MAX)
    .pipe(z.string().min(TEMPLATE_MIN, `Write at least ${TEMPLATE_MIN} characters.`))
    .superRefine((v, c) => {
      const bad = unknownPlaceholders(v);
      if (bad.length)
        c.addIssue({
          code: "custom",
          message: `Unknown placeholder: ${bad.map((b) => `{{${b}}}`).join(", ")}`,
        });
    }),
});

/** A buyer's reason for not accepting. */
export const declineReason = freeText(500).pipe(z.string().min(3, "Tell us what to change."));
