"use client";
import { hardNavigate } from "@/lib/navigate";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/misc";
import { acceptInvite } from "@/server/actions/account";

export function AcceptInvite({ token }: { token: string }) {
  const t = useTranslations("invite");
  const te = useTranslations("errors");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-3">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button
        size="lg"
        className="w-full"
        loading={pending}
        onClick={() =>
          start(async () => {
            const r = await acceptInvite({ token });
            if (!r.ok)
              return setError(
                r.error.code === "validation"
                  ? r.error.message
                  : r.error.code === "not_found"
                    ? t("invalid")
                    : te(r.error.code),
              );
            hardNavigate("/today");
          })
        }
      >
        {t("accept")}
      </Button>
    </div>
  );
}
