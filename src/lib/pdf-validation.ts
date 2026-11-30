import type { APIContext } from "astro";
import {
  DEPLOYMENT_ENV,
  OPENAI_API_KEY,
  PDF_IMPORT_ENABLED,
  PDF_VALIDATION_ENABLED,
  PDF_VALIDATION_EVALUATOR_IDS,
  SUPABASE_SECRET_KEY,
  SUPABASE_URL,
} from "astro:env/server";
import { createAdminClient } from "@/lib/supabase-admin";
import { createClient } from "@/lib/supabase";
import { inputTokenAccountingDiagnostic, sanitizedPdfErrorBody } from "@/lib/pdf-processing/accounting-diagnostic";
import { SpendingControlError } from "@/lib/pdf-processing/import-state";
import { PdfRequestError } from "@/lib/pdf-processing/manifest";
import { OpenAiPdfError } from "@/lib/pdf-processing/openai";
import { PdfReadError } from "@/lib/pdf-processing/reader-core";
import { createValidationService } from "@/lib/pdf-processing/service";
import type { ValidationService } from "@/lib/pdf-processing/service";
import type { ImportChannel } from "@/lib/pdf-processing/persistence";
import {
  importCreationAvailable,
  importErrorHttpStatus,
  importMutationIsSameOrigin,
  importOperationAvailable,
  importUserAuthorized,
  isImportResourceId,
  readBoundedImportJson,
} from "@/lib/pdf-import-access";
import type { ImportOperation } from "@/lib/pdf-import-access";
import { dependencyCode, dependencyStatus, logDiagnostic } from "@/lib/diagnostics";
import { pdfFailureEvent, sanitizePdfErrorCode } from "@/lib/pdf-security";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function evaluatorIds(): Set<string> {
  return new Set(
    (PDF_VALIDATION_EVALUATOR_IDS ?? "")
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter((value) => UUID.test(value)),
  );
}

// Missing configuration, preview, or the default-off switch all disable the experiment.
export function experimentAvailable(): boolean {
  return importCreationAvailable(importConfig(), "evaluation") && evaluatorIds().size > 0;
}

export function productImportAvailable(): boolean {
  return importCreationAvailable(importConfig(), "product");
}

function importConfig() {
  return {
    deploymentEnv: DEPLOYMENT_ENV,
    openAiApiKey: OPENAI_API_KEY,
    productEnabled: PDF_IMPORT_ENABLED,
    validationEnabled: PDF_VALIDATION_ENABLED,
    supabaseUrl: SUPABASE_URL,
    supabaseSecretKey: SUPABASE_SECRET_KEY,
  };
}

export function isEvaluator(userId: string | undefined): boolean {
  return Boolean(userId && experimentAvailable() && evaluatorIds().has(userId.toLowerCase()));
}

export function privateJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

// Content-free server trace for 5xx outcomes: fixed codes and identifiers only, never messages,
// provider/database bodies, source text or recipe content.
function logFailure(error: unknown, status: number, route: string, channel: ImportChannel, code: string) {
  const accountingDiagnostic = inputTokenAccountingDiagnostic(error);
  if (accountingDiagnostic) {
    // eslint-disable-next-line no-console
    console.error(JSON.stringify(accountingDiagnostic.privateEvent));
    return;
  }
  const providerError = error instanceof OpenAiPdfError && error.cause instanceof OpenAiPdfError ? error.cause : error;
  logDiagnostic({
    ...pdfFailureEvent(error, status, route, channel, code),
    ...(providerError instanceof OpenAiPdfError
      ? { provider_code: sanitizePdfErrorCode(providerError.code), provider_status: dependencyStatus(providerError) }
      : {}),
  });
}

function errorStatus(error: unknown): { code: string; status: number } {
  const code = sanitizePdfErrorCode((error as { code?: unknown } | null)?.code);
  if (code === "internal-error") return { code, status: 500 };
  if (error instanceof PdfRequestError) return { code, status: 400 };
  if (error instanceof PdfReadError) return { code, status: 422 };
  if (error instanceof OpenAiPdfError) return { code, status: 502 };
  if (error instanceof SpendingControlError) return { code, status: importErrorHttpStatus(code) };
  return { code: "internal-error", status: 500 };
}

// Sanitized error codes only: never provider bodies, source text or database messages.
export function errorResponse(error: unknown, route = "unknown", channel: ImportChannel = "evaluation"): Response {
  const { code, status } = errorStatus(error);
  if (status >= 500) logFailure(error, status, route, channel, code);
  return privateJson(sanitizedPdfErrorBody(error, code), status);
}

export interface GuardedRequest {
  service: ValidationService;
  ownerId: string;
  body: unknown;
}

// Session, evaluator allowlist, same-origin mutation and bounded JSON body, in that order.
export async function guard(
  context: APIContext,
  options: { channel?: ImportChannel; operation: ImportOperation; mutation: boolean; maxBodyBytes?: number },
): Promise<GuardedRequest | Response> {
  const channel = options.channel ?? "evaluation";
  const available = importOperationAvailable(importConfig(), channel, options.operation);
  if (!available)
    return privateJson({ error: channel === "product" ? "import_unavailable" : "experiment_unavailable" }, 503);
  const user = context.locals.user;
  if (!user) return privateJson({ error: "authentication_required" }, 401);
  if (!importUserAuthorized(channel, user.id, evaluatorIds())) return privateJson({ error: "forbidden" }, 403);
  if (options.mutation && !importMutationIsSameOrigin(context.request, context.url))
    return privateJson({ error: "cross_origin_forbidden" }, 403);
  for (const id of [context.params.id, context.params.decisionId])
    if (!isImportResourceId(id)) return privateJson({ error: "import-not-found" }, 404);
  const client = createAdminClient();
  const apiKey = OPENAI_API_KEY?.trim();
  const providerRequired = options.operation === "create" || options.operation === "batch";
  if (!client || (providerRequired && !apiKey))
    return privateJson({ error: channel === "product" ? "import_unavailable" : "experiment_unavailable" }, 503);
  let body: unknown = null;
  if (options.maxBodyBytes !== undefined) {
    const contentType = context.request.headers.get("content-type") ?? "";
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(contentType.trim()))
      return privateJson({ error: "unsupported-media-type" }, 415);
    try {
      body = await readBoundedImportJson(context.request, options.maxBodyBytes);
    } catch (error) {
      if (error instanceof PdfRequestError && error.code === "request-too-large")
        return privateJson({ error: error.code }, 413);
      return errorResponse(error, "request-body", channel);
    }
  }
  return {
    service: createValidationService({ client, ownerId: user.id, ...(apiKey ? { apiKey } : {}), channel }),
    ownerId: user.id,
    body,
  };
}

const READ_BACK_CHUNK = 100;

// Owner-scoped read-back through the cookie-bound client and RLS, never the privileged client.
export async function verifyReadBack(context: APIContext, ids: readonly string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  const importId = context.params.id;
  const logReadBackFailure = (reason: string, error?: unknown) => {
    logDiagnostic({
      event: "pdf_import_readback_error",
      reason,
      import_id: isImportResourceId(importId) ? (importId ?? null) : null,
      db_code: dependencyCode(error),
    });
  };
  const supabase = createClient(context.request.headers, context.cookies);
  if (!supabase) {
    logReadBackFailure("client-unavailable");
    return false;
  }
  // Chunked so a large import never exceeds request URL limits.
  const found = new Set<string>();
  for (let start = 0; start < ids.length; start += READ_BACK_CHUNK) {
    try {
      const { data, error } = await supabase
        .from("recipes")
        .select("id")
        .in("id", ids.slice(start, start + READ_BACK_CHUNK));
      if (error || !Array.isArray(data)) {
        logReadBackFailure(error ? "query" : "invalid-data", error);
        return false;
      }
      for (const row of data as ({ id?: unknown } | null)[]) {
        if (typeof row?.id !== "string") {
          logReadBackFailure("invalid-data");
          return false;
        }
        found.add(row.id);
      }
    } catch (error) {
      logReadBackFailure("unexpected", error);
      return false;
    }
  }
  const confirmed = ids.every((id) => found.has(id));
  if (!confirmed) logReadBackFailure("missing-rows");
  return confirmed;
}
