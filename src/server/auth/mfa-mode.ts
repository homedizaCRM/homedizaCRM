import "server-only";
import { env } from "@/server/env";

/** Whether two-step sign-in is switched on (env MFA_MODE). Parked and off by default (ADR 0015). */
export const mfaEnabled = () => env().MFA_MODE === "on";
