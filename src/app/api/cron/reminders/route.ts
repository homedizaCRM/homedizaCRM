import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "@/server/env";
import { runReminders } from "@/server/jobs/nightly";
import { defineExternalRoute } from "@/server/ops/route";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const digest = (v: string) => createHash("sha256").update(v).digest();

/** Vercel Cron sends `Authorization: Bearer <CRON_SECRET>`. Constant-time compare. */
function authorised(req: Request): boolean {
  const secret = env().CRON_SECRET;
  if (!secret) return false;
  const got = req.headers.get("authorization") ?? "";
  return timingSafeEqual(digest(got), digest(`Bearer ${secret}`));
}

/** Daily at 10:01 IST (04:31 UTC): buyer payment reminders for every firm. */
async function reminders(req: Request): Promise<Response> {
  if (!authorised(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const report = await runReminders();
  return Response.json(report, { status: report.failures ? 500 : 200 });
}

export const { GET } = defineExternalRoute(
  "cron.reminders",
  "System job authenticated by CRON_SECRET; takes no input; tenant ids come from server-written job schedules and each tenant runs in its own withTenant() transaction (covered by test/db/payment-reminders.test.ts).",
  { GET: reminders },
);
