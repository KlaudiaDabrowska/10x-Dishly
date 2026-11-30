import { dependencyStatus, logDiagnostic } from "./diagnostics.ts";

export type AuthFlow = "signin" | "signup";
export const AUTH_FAILURE_CODE = "auth_failed" as const;

const AUTH_FAILURE_MESSAGES: Record<AuthFlow, string> = {
  signin: "Nie udało się zalogować. Sprawdź dane i spróbuj ponownie.",
  signup: "Nie udało się utworzyć konta. Sprawdź dane i spróbuj ponownie.",
};

export function publicAuthError(flow: AuthFlow, code: string | null): string | null {
  return code === AUTH_FAILURE_CODE ? AUTH_FAILURE_MESSAGES[flow] : null;
}

export function authFailureLocation(flow: AuthFlow): string {
  return `/auth/${flow}?error=${AUTH_FAILURE_CODE}`;
}

const SESSION_REJECTIONS = new Set([
  "bad_jwt",
  "no_authorization",
  "session_expired",
  "session_not_found",
  "user_not_found",
  "refresh_token_not_found",
  "refresh_token_already_used",
  "invalid_jwt",
]);

export function isExpectedSessionError(error: { name: string; code?: string }): boolean {
  return error.name === "AuthSessionMissingError" || SESSION_REJECTIONS.has(error.code ?? "");
}

export function isAuthServiceError(error: { name: string; status?: number }): boolean {
  return (
    error.name === "AuthRetryableFetchError" ||
    error.name === "AuthUnknownError" ||
    (dependencyStatus(error) ?? 500) >= 500
  );
}

export function authUnavailable(operation: "session" | AuthFlow | "signout", error: unknown): Response {
  logDiagnostic({ event: "auth_service_error", operation, dependency_status: dependencyStatus(error) });
  return Response.json(
    { error: "infrastructure_unavailable" },
    {
      status: 503,
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}
