import { clientOperationId, OPERATION_ID_HEADER } from "../client-diagnostics.ts";
import { dependencyCode, logDiagnostic } from "../diagnostics.ts";
import { importMutationIsSameOrigin, readBoundedImportJson } from "../pdf-import-access.ts";
import { isRecipeId } from "./read.ts";
import { RecipeEditValidationError, RecipeWriteError } from "./write.ts";

export const RECIPE_EDIT_MAX_BODY_BYTES = 256 * 1024;

export interface RecipePatchContext {
  locals: { user: { id: string } | null };
  params: { id?: string };
  request: Request;
  url: URL;
}

export type RecipePatchExecutor = (
  ownerId: string,
  recipeId: string,
  body: unknown,
  context: RecipePatchContext,
) => Promise<{ recipeId: string; updatedAt: string }>;

function privateJson(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function logMutationAttempt(request: Request, operation: "edit" | "delete") {
  const attemptId = clientOperationId(request.headers.get(OPERATION_ID_HEADER));
  if (!attemptId) return;
  // eslint-disable-next-line no-console
  console.info(JSON.stringify({ event: "recipe_mutation_attempt", operation, attempt_id: attemptId }));
}

function logRecipeFailure(error: unknown, status: number, code: string, action: "edit" | "delete") {
  logDiagnostic({
    event: `recipe_${action}_error`,
    status,
    code,
    db_code: dependencyCode(error instanceof Error ? error.cause : error),
    failure_type: error instanceof RecipeWriteError ? "write" : "unexpected",
  });
}

function failure(error: unknown, action: "edit" | "delete"): Response {
  if (error instanceof RecipeEditValidationError)
    return privateJson({ error: "invalid-recipe-edit", issues: error.issues }, 422);
  if (error instanceof RecipeWriteError) {
    if (error.code === "recipe-not-found") return privateJson({ error: error.code }, 404);
    if (error.code === "recipe-conflict") return privateJson({ error: error.code }, 409);
    if (error.code === "infrastructure-unavailable") {
      logRecipeFailure(error, 503, "infrastructure_unavailable", action);
      return privateJson({ error: "infrastructure_unavailable" }, 503);
    }
  }
  logRecipeFailure(error, 500, "internal-error", action);
  return privateJson({ error: "internal-error" }, 500);
}

function authorizeMutation(context: RecipePatchContext): { ownerId: string; recipeId: string } | Response {
  const user = context.locals.user;
  if (!user) return privateJson({ error: "authentication_required" }, 401);
  if (!importMutationIsSameOrigin(context.request, context.url))
    return privateJson({ error: "cross_origin_forbidden" }, 403);
  const recipeId = context.params.id;
  if (!recipeId || !isRecipeId(recipeId)) return privateJson({ error: "recipe-not-found" }, 404);
  return { ownerId: user.id, recipeId };
}

export async function handleRecipePatch(context: RecipePatchContext, execute: RecipePatchExecutor): Promise<Response> {
  const access = authorizeMutation(context);
  if (access instanceof Response) return access;
  const { ownerId, recipeId } = access;
  const contentType = context.request.headers.get("content-type") ?? "";
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(contentType.trim()))
    return privateJson({ error: "unsupported-media-type" }, 415);

  let body: unknown;
  try {
    body = await readBoundedImportJson(context.request, RECIPE_EDIT_MAX_BODY_BYTES);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === "request-too-large") return privateJson({ error: code }, 413);
    return privateJson({ error: "invalid-json" }, 400);
  }

  try {
    logMutationAttempt(context.request, "edit");
    const result = await execute(ownerId, recipeId, body, context);
    if (result.recipeId !== recipeId || typeof result.updatedAt !== "string" || result.updatedAt.length === 0)
      throw new RecipeWriteError("internal-error");
    return privateJson({ recipeId: result.recipeId, updatedAt: result.updatedAt }, 200);
  } catch (error) {
    return failure(error, "edit");
  }
}

export async function handleRecipeDelete(
  context: RecipePatchContext,
  execute: (ownerId: string, recipeId: string) => Promise<void>,
): Promise<Response> {
  const access = authorizeMutation(context);
  if (access instanceof Response) return access;
  try {
    logMutationAttempt(context.request, "delete");
    await execute(access.ownerId, access.recipeId);
    return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return failure(error, "delete");
  }
}
