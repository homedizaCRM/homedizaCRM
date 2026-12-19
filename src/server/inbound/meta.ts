import "server-only";
import { env } from "@/server/env";

const GRAPH = "https://graph.facebook.com/v21.0";

/** A fictional lead, used in development and tests when a source has a "fake-" page token. */
const FAKE_LEAD = (id: string) => ({
  id,
  ad_name: "Sample ad",
  field_data: [
    { name: "full_name", values: ["Sample Meta Lead"] },
    {
      name: "phone_number",
      values: [`+9170000${id.replace(/\D/g, "").padStart(5, "0").slice(-5)}`],
    },
  ],
});

/**
 * Fetch a lead's fields from the Graph API with the page access token. The token goes in the
 * Authorization header, never in the URL, so it cannot end up in proxy or access logs.
 */
export async function fetchMetaLead(leadgenId: string, pageToken: string): Promise<unknown> {
  if (!/^[\w-]{1,64}$/.test(leadgenId)) throw new Error("bad leadgen id");
  if (pageToken.startsWith("fake-") && ["development", "test", "demo"].includes(env().APP_ENV))
    return FAKE_LEAD(leadgenId);
  const res = await fetch(
    `${GRAPH}/${leadgenId}?fields=id,field_data,ad_name,form_id,created_time`,
    {
      headers: { Authorization: `Bearer ${pageToken}` },
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!res.ok) throw new Error(`graph ${res.status}`);
  return res.json();
}
