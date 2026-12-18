import "server-only";
import { notFound, redirect } from "next/navigation";
import {
  ForbiddenError,
  MfaRequiredError,
  NoTenantError,
  NotFoundError,
  UnauthorizedError,
} from "./errors";

/** Run a page-level load and turn known errors into navigation. */
export async function load<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof UnauthorizedError)
      redirect(e.reason === "idle" ? "/sign-in?reason=idle" : "/sign-in");
    if (e instanceof MfaRequiredError) redirect("/mfa");
    if (e instanceof NoTenantError) redirect("/onboarding");
    if (e instanceof NotFoundError) notFound();
    if (e instanceof ForbiddenError) redirect("/no-access");
    throw e;
  }
}
