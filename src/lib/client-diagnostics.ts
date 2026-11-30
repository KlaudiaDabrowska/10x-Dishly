export const CLIENT_FAILURES = [
  "pdf-reader-load",
  "pdf-reader-runtime",
  "recipe-edit-transport",
  "recipe-edit-response",
  "recipe-delete-transport",
] as const;

export const OPERATION_ID_HEADER = "X-Dishly-Operation";
const OPERATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function clientOperationId(value: unknown): string | null {
  return typeof value === "string" && OPERATION_ID.test(value) ? value : null;
}

export function reportClientFailure(operation: (typeof CLIENT_FAILURES)[number], attemptId?: string): void {
  void fetch("/api/ops/client-failure", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ operation, attemptId }),
    keepalive: true,
  }).catch(() => undefined);
}
