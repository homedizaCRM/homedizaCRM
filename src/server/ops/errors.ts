import { ForbiddenError, NotFoundError } from "@/server/policy";

export { ForbiddenError, NotFoundError };

export class UnauthorizedError extends Error {
  readonly code = "unauthorized";
  constructor(readonly reason: "signed_out" | "idle" | "revoked" = "signed_out") {
    super("Please sign in again.");
  }
}

/** Signed in, but this session has not passed TOTP yet (or the role requires enrolment). */
export class MfaRequiredError extends Error {
  readonly code = "mfa_required";
  constructor(readonly enrolled: boolean) {
    super("Two-step verification is required.");
  }
}

/** Signed in with no active firm membership. */
export class NoTenantError extends Error {
  readonly code = "no_tenant";
  constructor() {
    super("You are not part of a firm yet.");
  }
}

export class ValidationError extends Error {
  readonly code = "validation";
  constructor(
    message: string,
    readonly fieldErrors: Record<string, string[]> = {},
  ) {
    super(message);
  }
}

export class ConflictError extends Error {
  readonly code = "conflict";
}

export class RateLimitedError extends Error {
  readonly code = "rate_limited";
  constructor(readonly retryAfterSeconds: number) {
    super("Too many attempts. Please wait a moment and try again.");
  }
}

/** The firm's plan has ended (after grace): it can view and export, but not change anything. */
export class ReadOnlyError extends Error {
  readonly code = "read_only";
  constructor() {
    super("Your plan has ended. Pay in Settings, Billing to make changes again.");
  }
}

export type KnownError =
  | ForbiddenError
  | NotFoundError
  | UnauthorizedError
  | MfaRequiredError
  | NoTenantError
  | ValidationError
  | ConflictError
  | RateLimitedError
  | ReadOnlyError;

export function isKnownError(e: unknown): e is KnownError {
  return (
    e instanceof ForbiddenError ||
    e instanceof NotFoundError ||
    e instanceof UnauthorizedError ||
    e instanceof MfaRequiredError ||
    e instanceof NoTenantError ||
    e instanceof ValidationError ||
    e instanceof ConflictError ||
    e instanceof RateLimitedError ||
    e instanceof ReadOnlyError
  );
}

export type ActionError = {
  code: KnownError["code"] | "internal";
  message: string;
  fieldErrors?: Record<string, string[]>;
};
export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: ActionError };

export function toActionError(e: unknown): ActionError {
  if (isKnownError(e)) {
    return {
      code: e.code,
      message: e.message,
      ...(e instanceof ValidationError ? { fieldErrors: e.fieldErrors } : {}),
    };
  }
  return { code: "internal", message: "Something went wrong. Please try again." };
}
