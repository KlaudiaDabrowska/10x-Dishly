import type { APIRoute } from "astro";
import { CLIENT_FAILURES, clientOperationId } from "@/lib/client-diagnostics";
import { logDiagnostic } from "@/lib/diagnostics";
import { importMutationIsSameOrigin, readBoundedImportJson } from "@/lib/pdf-import-access";

export const POST: APIRoute = async ({ locals, request, url }) => {
  if (!locals.user) return new Response(null, { status: 401 });
  if (!importMutationIsSameOrigin(request, url)) return new Response(null, { status: 403 });
  let body: unknown;
  try {
    body = await readBoundedImportJson(request, 128);
  } catch {
    return new Response(null, { status: 400 });
  }
  const payload = body as { operation?: unknown; attemptId?: unknown } | null;
  const failure = CLIENT_FAILURES.find((event) => event === payload?.operation);
  if (!failure) return new Response(null, { status: 400 });
  logDiagnostic({
    event: "client_operation_error",
    operation: failure,
    attempt_id: clientOperationId(payload?.attemptId),
  });
  return new Response(null, { status: 204 });
};
