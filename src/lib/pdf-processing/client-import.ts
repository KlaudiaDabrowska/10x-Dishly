import { useCallback, useEffect, useRef, useState } from "react";
import { reportClientFailure } from "../client-diagnostics.ts";
import { PDF_OMISSION_RULES, sourceItemKey } from "./contracts.ts";
import type { PublicDecisionReference, RecipeCandidate } from "./contracts.ts";
import { batchFromManifest } from "./manifest.ts";
import type { SourceManifest } from "./manifest.ts";
import { canonicalIncompleteCandidates, reconcileCandidates } from "./reconcile.ts";
import { PdfReadError } from "./reader-core.ts";
import type { ReadResult, ReaderFile } from "./reader-core.ts";

export type ClientImportStage = "idle" | "reading" | "recognizing" | "saving" | "done" | "failed" | "cancelled";

export interface ReturnedCandidate {
  batchIndex: number;
  candidateIndex: number;
  status: "complete" | "incomplete";
  candidate: RecipeCandidate;
  warnings: string[];
  explanations: string[];
}

export interface ClientImportOutcome {
  status: string;
  saved: number;
  alreadySaved: number;
  pending: number;
  readBack: boolean;
  kept?: number;
  discarded?: number;
  decisions?: PublicDecisionReference[];
}

export type ClientDecisionStatus = "pending" | "keeping" | "discarding" | "kept" | "discarded" | "error";

export interface ClientRecipeDecision {
  decisionId: string;
  sourceStart: RecipeCandidate["sourceStart"];
  candidate: RecipeCandidate;
  missingMessages: string[];
  status: ClientDecisionStatus;
  errorCode: string | null;
}

export interface ClientImportState {
  stage: ClientImportStage;
  progress: { done: number; total: number } | null;
  errorCode: string | null;
  outcome: ClientImportOutcome | null;
  candidates: ReturnedCandidate[];
  pending: ReturnedCandidate[];
  decisions: ClientRecipeDecision[];
  importId: string | null;
}

interface ImportCreated {
  importId: string;
  manifestDigest: string;
  manifest: SourceManifest;
}

export type ClientImportEvent =
  | { type: "started"; at: number }
  | { type: "read"; at: number; source: ReadResult["source"] }
  | { type: "manifest"; batchCount: number }
  | { type: "batch"; durationMs: number }
  | { type: "recognized"; at: number }
  | {
      type: "finished";
      at: number;
      stage: ClientImportStage;
      errorCode: string | null;
      importId: string | null;
      outcome: ClientImportOutcome | null;
    };

export class ClientRequestFailure extends Error {
  readonly code: string;
  readonly lost: boolean;

  constructor(code: string, lost = false) {
    const normalized = normalizeClientErrorCode(code);
    super(normalized);
    this.name = "ClientRequestFailure";
    this.code = normalized;
    this.lost = lost;
  }
}

const CLIENT_ERROR_CODES = new Set([
  "active-import-exists",
  "authentication-required",
  "authentication_required",
  "batch-already-dispatched",
  "batch-already-processed",
  "batch-result-recording-failed",
  "batch-results-missing",
  "batch-too-large",
  "browser-required",
  "cancelled",
  "cross_origin_forbidden",
  "decision-conflict",
  "decision-payload-mismatch",
  "decision-resolution-failed",
  "encrypted-document",
  "experiment_unavailable",
  "file-size-changed",
  "file-too-large",
  "finalization-failed",
  "forbidden",
  "import-budget-insufficient",
  "import-cancel-failed",
  "import-creation-failed",
  "import-id-conflict",
  "import-not-found",
  "import-not-processing",
  "import-read-failed",
  "import-update-failed",
  "import_unavailable",
  "input-token-accounting-mismatch",
  "input-token-count-incompatible",
  "input-token-count-unavailable",
  "input-token-limit-exceeded",
  "internal-error",
  "invalid-document",
  "invalid-file-size",
  "invalid-json",
  "invalid-layout",
  "invalid-page-count",
  "invalid-page-sequence",
  "invalid-processing-start",
  "invalid-request",
  "invalid-response",
  "manifest-mismatch",
  "network-error",
  "outcome-missing",
  "output-token-accounting-mismatch",
  "output-token-limit-exceeded",
  "payload-digest-mismatch",
  "pricing-model-incompatible",
  "processing-timeout",
  "provider-blocked",
  "provider-configuration-error",
  "provider-http-error",
  "provider-incomplete-response",
  "provider-invalid-structured-output",
  "provider-malformed-json",
  "provider-malformed-response",
  "provider-missing-candidates",
  "provider-missing-output",
  "provider-missing-usage",
  "provider-rate-limited",
  "provider-refused",
  "provider-response-too-large",
  "provider-server-error",
  "provider-timeout",
  "provider-transport-error",
  "read-back-unconfirmed",
  "reader-timeout",
  "reconciliation-failed",
  "request-too-large",
  "reservation-failed",
  "text-too-large",
  "too-many-batches",
  "too-many-pages",
  "unexpected-error",
  "unreadable-document",
  "unsupported-media-type",
  "worker-origin",
]);

export function normalizeClientErrorCode(value: unknown): string {
  return typeof value === "string" && CLIENT_ERROR_CODES.has(value) ? value : "unexpected-error";
}

type RequestJson = <T>(path: string, init?: RequestInit, signal?: AbortSignal) => Promise<T>;

const INITIAL_STATE: ClientImportState = {
  stage: "idle",
  progress: null,
  errorCode: null,
  outcome: null,
  candidates: [],
  pending: [],
  decisions: [],
  importId: null,
};

// Private JSON calls only. Bodies stay in memory and are never logged or cached.
export async function requestImportJson<T>(path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      ...(signal ? { signal } : {}),
      credentials: "same-origin",
      cache: "no-store",
      headers: init.body ? { "content-type": "application/json" } : {},
    });
  } catch {
    if (signal?.aborted) throw new ClientRequestFailure("cancelled");
    throw new ClientRequestFailure("network-error", true);
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    if (response.ok) throw new ClientRequestFailure("invalid-response", true);
  }
  if (!response.ok) {
    const code = (body as { error?: unknown } | null)?.error;
    throw new ClientRequestFailure(normalizeClientErrorCode(code));
  }
  return body as T;
}

async function recoverStatus(apiBase: string, id: string, request: RequestJson): Promise<ClientImportOutcome | null> {
  try {
    const status = await request<{
      status: string;
      outcome: Omit<ClientImportOutcome, "status" | "readBack"> | null;
      readBack: boolean;
    }>(`${apiBase}/${id}`);
    if (status.status === "committed" && status.outcome)
      return { status: status.status, ...status.outcome, readBack: status.readBack };
    return { status: status.status, saved: 0, alreadySaved: 0, pending: 0, readBack: false };
  } catch {
    return null;
  }
}

export async function recoverFailedClientImport(options: {
  apiBase: string;
  importId: string;
  dispatched: boolean;
  request?: RequestJson;
}): Promise<{ outcome: ClientImportOutcome | null; cleanupImportId: string | null }> {
  if (!options.dispatched) return { outcome: null, cleanupImportId: null };
  const request = options.request ?? requestImportJson;
  const outcome = await recoverStatus(options.apiBase, options.importId, request);
  if (outcome?.status === "processing")
    await request(`${options.apiBase}/${options.importId}`, { method: "DELETE" }).catch(() => undefined);
  return { outcome, cleanupImportId: outcome ? null : options.importId };
}

function decisionStatus(reference: PublicDecisionReference): ClientDecisionStatus {
  return reference.state;
}

export function joinProductDecisions(
  candidates: readonly ReturnedCandidate[],
  outcome: ClientImportOutcome,
): ClientRecipeDecision[] {
  const byBatch = new Map<
    number,
    {
      batchIndex: number;
      validations: { status: ReturnedCandidate["status"]; candidate: RecipeCandidate; warnings: string[] }[];
    }
  >();
  for (const item of candidates) {
    const group = byBatch.get(item.batchIndex) ?? { batchIndex: item.batchIndex, validations: [] };
    group.validations.push({ status: item.status, candidate: item.candidate, warnings: item.warnings });
    byBatch.set(item.batchIndex, group);
  }
  const canonical = canonicalIncompleteCandidates(reconcileCandidates([...byBatch.values()]));
  const candidatesBySource = new Map(canonical.map((item) => [sourceItemKey(item.candidate.sourceStart), item]));
  const references = outcome.decisions ?? [];
  if (references.length !== canonical.length) throw new ClientRequestFailure("invalid-response");

  return references.map((reference) => {
    const matched = candidatesBySource.get(sourceItemKey(reference.sourceStart));
    if (!matched) throw new ClientRequestFailure("invalid-response");
    return {
      decisionId: reference.decisionId,
      sourceStart: reference.sourceStart,
      candidate: matched.candidate,
      missingMessages: reference.missingReasonCodes.map((code) => PDF_OMISSION_RULES[code].explanation),
      status: decisionStatus(reference),
      errorCode: null,
    };
  });
}

export function mergeDecisionReferences(
  current: readonly ClientRecipeDecision[],
  references: readonly PublicDecisionReference[],
): ClientRecipeDecision[] {
  const byId = new Map(references.map((reference) => [reference.decisionId, reference]));
  return current.map((item) => {
    const reference = byId.get(item.decisionId);
    if (!reference) return item;
    const preserveLocalState = reference.state === "pending" && item.status !== "pending";
    return {
      ...item,
      sourceStart: reference.sourceStart,
      missingMessages: reference.missingReasonCodes.map((code) => PDF_OMISSION_RULES[code].explanation),
      status: preserveLocalState ? item.status : decisionStatus(reference),
      errorCode: preserveLocalState ? item.errorCode : null,
    };
  });
}

export function mergeDecisionOutcome(
  current: ClientImportOutcome | null,
  incoming: ClientImportOutcome,
): ClientImportOutcome {
  if (current?.status !== "committed" || incoming.status !== "committed") return incoming;
  const currentRecipeCount = current.saved + current.alreadySaved;
  const incomingRecipeCount = incoming.saved + incoming.alreadySaved;
  const readBack =
    incomingRecipeCount < currentRecipeCount
      ? current.readBack
      : incomingRecipeCount > currentRecipeCount
        ? incoming.readBack
        : current.readBack || incoming.readBack;
  return {
    ...incoming,
    saved: Math.max(current.saved, incoming.saved),
    alreadySaved: Math.max(current.alreadySaved, incoming.alreadySaved),
    pending: Math.min(current.pending, incoming.pending),
    kept: Math.max(current.kept ?? 0, incoming.kept ?? 0),
    discarded: Math.max(current.discarded ?? 0, incoming.discarded ?? 0),
    readBack,
  };
}

export function hasUnresolvedLocalDecisions(decisions: readonly ClientRecipeDecision[]): boolean {
  return decisions.some(
    (decision) =>
      decision.status === "pending" ||
      decision.status === "keeping" ||
      decision.status === "discarding" ||
      decision.status === "error",
  );
}

export function warnBeforeUnresolvedDecisionNavigation(
  decisions: readonly ClientRecipeDecision[],
  event: Pick<BeforeUnloadEvent, "preventDefault" | "returnValue">,
): boolean {
  if (!hasUnresolvedLocalDecisions(decisions)) return false;
  event.preventDefault();
  // Legacy browser support still requires returnValue in addition to preventDefault.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  event.returnValue = "";
  return true;
}

export type LocalDecisionClearingAction = "reset" | "new-file" | "rerun";

export function mayClearLocalDecisions(
  _action: LocalDecisionClearingAction,
  decisions: readonly ClientRecipeDecision[],
  capability: "product" | undefined,
  confirm: () => boolean,
): boolean {
  return capability !== "product" || !hasUnresolvedLocalDecisions(decisions) || confirm();
}

export function canResolveClientDecision(
  decision: ClientRecipeDecision | undefined,
  alreadyResolving: boolean,
): decision is ClientRecipeDecision {
  return Boolean(decision && !alreadyResolving && (decision.status === "pending" || decision.status === "error"));
}

interface ResolveDecisionResult {
  decision: PublicDecisionReference;
  outcome: Omit<ClientImportOutcome, "readBack">;
  readBack: boolean;
}

export async function resolveClientDecision(options: {
  apiBase: string;
  importId: string;
  decision: ClientRecipeDecision;
  action: "keep" | "discard";
  request?: RequestJson;
  sleep?: (milliseconds: number) => Promise<void>;
}): Promise<{ outcome: ClientImportOutcome; decision: PublicDecisionReference }> {
  const request = options.request ?? requestImportJson;
  const sleep = options.sleep ?? ((milliseconds) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  try {
    const result = await request<ResolveDecisionResult>(
      `${options.apiBase}/${options.importId}/decisions/${options.decision.decisionId}`,
      {
        method: "POST",
        body: JSON.stringify(
          options.action === "keep" ? { action: "keep", candidate: options.decision.candidate } : { action: "discard" },
        ),
      },
    );
    return { outcome: { ...result.outcome, readBack: result.readBack }, decision: result.decision };
  } catch (failure) {
    if (!(failure instanceof ClientRequestFailure && failure.lost)) throw failure;
    const expected = options.action === "keep" ? "kept" : "discarded";
    const recovered = await recoverResolvedDecisionStatus(
      options.apiBase,
      options.importId,
      options.decision.decisionId,
      expected,
      request,
      sleep,
    );
    if (!recovered) throw failure;
    return recovered;
  }
}

const FINALIZE_RECOVERY_DELAYS_MS = [0, 250, 500, 1_000, 2_000] as const;
const NON_TERMINAL_IMPORT_STATUSES = new Set(["created", "processing", "ready"]);

async function recoverFinalizedStatus(
  apiBase: string,
  id: string,
  request: RequestJson,
  sleep: (milliseconds: number) => Promise<void>,
): Promise<ClientImportOutcome | null> {
  let lastKnown: ClientImportOutcome | null = null;
  for (const delay of FINALIZE_RECOVERY_DELAYS_MS) {
    if (delay > 0) await sleep(delay);
    const recovered = await recoverStatus(apiBase, id, request);
    if (!recovered) continue;
    lastKnown = recovered;
    if (!NON_TERMINAL_IMPORT_STATUSES.has(recovered.status)) return recovered;
  }
  return lastKnown;
}

async function recoverResolvedDecisionStatus(
  apiBase: string,
  importId: string,
  decisionId: string,
  expected: "kept" | "discarded",
  request: RequestJson,
  sleep: (milliseconds: number) => Promise<void>,
): Promise<{ outcome: ClientImportOutcome; decision: PublicDecisionReference } | null> {
  for (const delay of FINALIZE_RECOVERY_DELAYS_MS) {
    if (delay > 0) await sleep(delay);
    const recovered = await recoverStatus(apiBase, importId, request);
    const reference = recovered?.decisions?.find((item) => item.decisionId === decisionId);
    if (recovered && reference?.state === expected) return { outcome: recovered, decision: reference };
    if (reference && reference.state !== "pending") return null;
  }
  return null;
}

export interface ExecuteClientImportOptions {
  apiBase: string;
  file: ReaderFile;
  signal: AbortSignal;
  importId: string;
  read: (file: ReaderFile, options: { signal: AbortSignal }) => Promise<ReadResult>;
  request?: RequestJson;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  onImportDispatched?: () => void;
  update: (state: Partial<ClientImportState>) => void;
  event?: (event: ClientImportEvent) => void;
}

export async function executeClientImport(options: ExecuteClientImportOptions): Promise<{
  outcome: ClientImportOutcome;
  candidates: ReturnedCandidate[];
}> {
  const request = options.request ?? requestImportJson;
  const now = options.now ?? (() => performance.now());
  const sleep = options.sleep ?? ((milliseconds) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  options.update({ stage: "reading" });
  let created: ImportCreated;
  let candidates: ReturnedCandidate[] = [];
  {
    const read = await options.read(options.file, { signal: options.signal });
    options.event?.({ type: "read", at: now(), source: read.source });
    options.update({ stage: "recognizing", importId: options.importId });
    options.onImportDispatched?.();
    created = await request<ImportCreated>(
      options.apiBase,
      {
        method: "POST",
        body: JSON.stringify({ importId: options.importId, source: read.source, pages: read.pages }),
      },
      options.signal,
    );
    if (created.importId !== options.importId) throw new ClientRequestFailure("invalid-response");
    const total = created.manifest.batches.length;
    options.event?.({ type: "manifest", batchCount: total });
    options.update({ progress: { done: 0, total } });
    for (const entry of created.manifest.batches) {
      if (options.signal.aborted) throw new ClientRequestFailure("cancelled");
      const startedAt = now();
      const batch = batchFromManifest(read.source, read.pages, entry);
      const result = await request<{ candidates: ReturnedCandidate[] }>(
        `${options.apiBase}/${options.importId}/batch`,
        { method: "POST", body: JSON.stringify(batch) },
        options.signal,
      );
      options.event?.({ type: "batch", durationMs: now() - startedAt });
      candidates = [...candidates, ...result.candidates];
      options.update({ candidates, progress: { done: entry.batchIndex + 1, total } });
    }
  }
  // The block above releases extracted source text before finalization.
  options.event?.({ type: "recognized", at: now() });
  options.update({ stage: "saving" });
  let outcome: ClientImportOutcome;
  try {
    outcome = await request<ClientImportOutcome>(
      `${options.apiBase}/${options.importId}/finalize`,
      {
        method: "POST",
        body: JSON.stringify({
          manifestDigest: created.manifestDigest,
          candidates: candidates.map(({ batchIndex, candidateIndex, candidate }) => ({
            batchIndex,
            candidateIndex,
            candidate,
          })),
        }),
      },
      options.signal,
    );
  } catch (failure) {
    // A lost response is resolved by status lookup, never by another model call.
    const recoverable = failure instanceof ClientRequestFailure && (failure.lost || failure.code === "cancelled");
    if (!recoverable) throw failure;
    const recovered = await recoverFinalizedStatus(options.apiBase, options.importId, request, sleep);
    if (!recovered || (failure.code === "cancelled" && recovered.status !== "committed")) throw failure;
    outcome = recovered;
  }
  return { outcome, candidates };
}

export type ProductCompletion = "redirect" | "pending" | "discarded" | "empty" | "unconfirmed" | "failure";

export function importIdForEvidence(importId: string, dispatched: boolean): string | null {
  return dispatched ? importId : null;
}

export function productCompletion(outcome: ClientImportOutcome): ProductCompletion {
  if (NON_TERMINAL_IMPORT_STATUSES.has(outcome.status)) return "unconfirmed";
  if (outcome.status !== "committed") return "failure";
  if (!outcome.readBack) return "unconfirmed";
  if (outcome.pending > 0) return "pending";
  if (outcome.saved === 0 && outcome.alreadySaved === 0 && (outcome.discarded ?? 0) > 0) return "discarded";
  if (outcome.saved === 0 && outcome.alreadySaved === 0) return "empty";
  return "redirect";
}

const FILE_CODES = new Set(["file-too-large", "invalid-file-size", "file-size-changed"]);
const PAGE_CODES = new Set(["too-many-pages", "invalid-page-count"]);
const UNREADABLE_CODES = new Set([
  "encrypted-document",
  "invalid-document",
  "invalid-layout",
  "unreadable-document",
  "worker-origin",
]);
const SESSION_CODES = new Set(["authentication_required", "authentication-required"]);
const UNAVAILABLE_CODES = new Set(["import_unavailable"]);
const ACTIVE_CODES = new Set(["active-import-exists", "import-not-processing"]);
const BUDGET_CODES = new Set(["import-budget-insufficient", "reservation-failed"]);
const TIMEOUT_CODES = new Set(["reader-timeout", "processing-timeout", "provider-timeout"]);
const PROVIDER_CODES = new Set([
  "provider-blocked",
  "provider-configuration-error",
  "provider-http-error",
  "provider-incomplete-response",
  "provider-invalid-structured-output",
  "provider-malformed-json",
  "provider-malformed-response",
  "provider-missing-candidates",
  "provider-missing-output",
  "provider-missing-usage",
  "provider-rate-limited",
  "provider-refused",
  "provider-response-too-large",
  "provider-server-error",
  "provider-transport-error",
  "output-token-limit-exceeded",
]);

export interface PolishImportError {
  title: string;
  action: string;
}

export function polishImportError(code: string | null): PolishImportError {
  if (FILE_CODES.has(code ?? ""))
    return { title: "Plik jest za duży.", action: "Wybierz plik PDF o rozmiarze do 20 MB." };
  if (PAGE_CODES.has(code ?? ""))
    return { title: "Dokument ma za dużo stron.", action: "Wybierz plik PDF zawierający maksymalnie 115 stron." };
  if (UNREADABLE_CODES.has(code ?? ""))
    return {
      title: "Nie udało się odczytać tekstu z tego PDF-a.",
      action: "Wybierz niezaszyfrowany PDF z tekstem. Skan dokumentu nie jest jeszcze obsługiwany.",
    };
  if (code === "network-error")
    return { title: "Utracono połączenie z serwerem.", action: "Sprawdź internet i wybierz plik ponownie." };
  if (UNAVAILABLE_CODES.has(code ?? ""))
    return { title: "Import PDF jest teraz niedostępny.", action: "Spróbuj ponownie później." };
  if (SESSION_CODES.has(code ?? ""))
    return { title: "Twoja sesja wygasła.", action: "Zaloguj się ponownie, a następnie ponownie wybierz plik." };
  if (ACTIVE_CODES.has(code ?? ""))
    return { title: "Masz już rozpoczęty import.", action: "Odczekaj chwilę i ponownie wybierz plik." };
  if (BUDGET_CODES.has(code ?? ""))
    return { title: "Limit importów został wykorzystany.", action: "Spróbuj ponownie w przyszłym miesiącu." };
  if (TIMEOUT_CODES.has(code ?? ""))
    return { title: "Przetwarzanie trwało zbyt długo.", action: "Wybierz plik ponownie i spróbuj jeszcze raz." };
  if (PROVIDER_CODES.has(code ?? ""))
    return { title: "Nie udało się rozpoznać przepisów.", action: "Wybierz plik ponownie i spróbuj później." };
  if (code === "cancelled")
    return { title: "Import został anulowany.", action: "Aby spróbować ponownie, ponownie wybierz plik." };
  if (code === "no-recipes")
    return { title: "Nie rozpoznano żadnych przepisów.", action: "Wybierz inny plik PDF i spróbuj ponownie." };
  if (code === "read-back-unconfirmed")
    return {
      title: "Nie udało się potwierdzić zapisu przepisów.",
      action: "Sprawdź swoją kolekcję przed ponownym importem.",
    };
  return { title: "Import nie został zakończony.", action: "Wybierz plik ponownie i spróbuj jeszcze raz." };
}

export function useClientImport(options: {
  apiBase: string;
  onEvent?: (event: ClientImportEvent) => void;
  decisionCapability?: "product";
  confirmClearDecisions?: () => boolean;
}) {
  const [state, setState] = useState<ClientImportState>(INITIAL_STATE);
  const abortRef = useRef<AbortController | null>(null);
  const activeImport = useRef<string | null>(null);
  const unconfirmedImport = useRef<string | null>(null);
  const resolvingDecisions = useRef(new Set<string>());
  const decisionsRef = useRef<ClientRecipeDecision[]>([]);
  const eventRef = useRef(options.onEvent);

  useEffect(() => {
    eventRef.current = options.onEvent;
  }, [options.onEvent]);

  const update = useCallback((change: Partial<ClientImportState>) => {
    setState((current) => ({ ...current, ...change }));
  }, []);

  useEffect(() => {
    decisionsRef.current = state.decisions;
  }, [state.decisions]);

  const confirmClearDecisions = useCallback(
    (action: LocalDecisionClearingAction) =>
      mayClearLocalDecisions(
        action,
        decisionsRef.current,
        options.decisionCapability,
        options.confirmClearDecisions ??
          (() =>
            window.confirm(
              "Nierozstrzygnięte przepisy są dostępne tylko w tej karcie. Czy na pewno chcesz je porzucić?",
            )),
      ),
    [options.confirmClearDecisions, options.decisionCapability],
  );

  const reset = useCallback(() => {
    if (!confirmClearDecisions("reset")) return false;
    setState(INITIAL_STATE);
    return true;
  }, [confirmClearDecisions]);

  const cancel = useCallback(async () => {
    abortRef.current?.abort();
    const id = activeImport.current;
    if (!id) return;
    try {
      const outcome = await requestImportJson<ClientImportOutcome>(`${options.apiBase}/${id}`, { method: "DELETE" });
      update({ outcome: { ...outcome, readBack: false } });
    } catch {
      // The run loop resolves the confirmed status after aborting.
    }
  }, [options.apiBase, update]);

  useEffect(() => {
    const cancelOnClose = () => {
      const id = activeImport.current ?? unconfirmedImport.current;
      if (id) void fetch(`${options.apiBase}/${id}`, { method: "DELETE", keepalive: true });
    };
    window.addEventListener("pagehide", cancelOnClose);
    return () => {
      window.removeEventListener("pagehide", cancelOnClose);
    };
  }, [options.apiBase]);

  useEffect(() => {
    if (options.decisionCapability !== "product") return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      warnBeforeUnresolvedDecisionNavigation(decisionsRef.current, event);
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => {
      window.removeEventListener("beforeunload", warnBeforeLeaving);
    };
  }, [options.decisionCapability]);

  const run = useCallback(
    async (file: File) => {
      if (!confirmClearDecisions(state.stage === "done" ? "rerun" : "new-file")) return;
      setState(INITIAL_STATE);
      const startedAt = performance.now();
      eventRef.current?.({ type: "started", at: startedAt });
      const abort = new AbortController();
      abortRef.current = abort;
      const previous = unconfirmedImport.current;
      unconfirmedImport.current = null;
      if (previous)
        await requestImportJson(`${options.apiBase}/${previous}`, { method: "DELETE" }).catch(() => undefined);
      const id = crypto.randomUUID();
      const importLifecycle = { dispatched: false };
      let readerLoaded = false;
      try {
        const { readPdf } = await import("./browser-reader.ts");
        readerLoaded = true;
        const result = await executeClientImport({
          apiBase: options.apiBase,
          file,
          signal: abort.signal,
          importId: id,
          read: readPdf,
          onImportDispatched: () => {
            importLifecycle.dispatched = true;
            activeImport.current = id;
          },
          update,
          event: (event) => eventRef.current?.(event),
        });
        if (NON_TERMINAL_IMPORT_STATUSES.has(result.outcome.status)) unconfirmedImport.current = id;
        activeImport.current = null;
        const pending = result.candidates.filter((candidate) => candidate.status !== "complete");
        const decisions =
          options.decisionCapability === "product" ? joinProductDecisions(result.candidates, result.outcome) : [];
        const terminal =
          result.outcome.status === "committed"
            ? "done"
            : result.outcome.status === "cancelled"
              ? "cancelled"
              : "failed";
        update({ stage: terminal, outcome: result.outcome, candidates: result.candidates, pending, decisions });
        eventRef.current?.({
          type: "finished",
          at: performance.now(),
          stage: terminal,
          errorCode: null,
          importId: importIdForEvidence(id, importLifecycle.dispatched),
          outcome: result.outcome,
        });
      } catch (failure) {
        if (options.decisionCapability === "product" && !abort.signal.aborted && !importLifecycle.dispatched) {
          if (!readerLoaded) reportClientFailure("pdf-reader-load");
          else if (!(failure instanceof PdfReadError) || failure.unexpected) reportClientFailure("pdf-reader-runtime");
        }
        const code = normalizeClientErrorCode(failure instanceof Error && "code" in failure ? failure.code : null);
        const recovery = await recoverFailedClientImport({
          apiBase: options.apiBase,
          importId: id,
          dispatched: importLifecycle.dispatched,
        });
        const recovered = recovery.outcome;
        if (recovered?.status === "committed") {
          activeImport.current = null;
          update({ stage: "done", outcome: recovered, errorCode: code });
          eventRef.current?.({
            type: "finished",
            at: performance.now(),
            stage: "done",
            errorCode: code,
            importId: importIdForEvidence(id, importLifecycle.dispatched),
            outcome: recovered,
          });
          return;
        }
        if (recovery.cleanupImportId) unconfirmedImport.current = recovery.cleanupImportId;
        activeImport.current = null;
        const terminal = code === "cancelled" ? "cancelled" : "failed";
        update({ stage: terminal, outcome: recovered, errorCode: code });
        eventRef.current?.({
          type: "finished",
          at: performance.now(),
          stage: terminal,
          errorCode: code,
          importId: importIdForEvidence(id, importLifecycle.dispatched),
          outcome: recovered,
        });
      } finally {
        abortRef.current = null;
      }
    },
    [confirmClearDecisions, options.apiBase, options.decisionCapability, state.stage, update],
  );

  const resolveDecision = useCallback(
    async (decisionId: string, action: "keep" | "discard") => {
      if (options.decisionCapability !== "product" || !state.importId) return;
      const decision = state.decisions.find((item) => item.decisionId === decisionId);
      if (!canResolveClientDecision(decision, resolvingDecisions.current.has(decisionId))) return;
      resolvingDecisions.current.add(decisionId);
      setState((current) => ({
        ...current,
        decisions: current.decisions.map((item) =>
          item.decisionId === decisionId
            ? { ...item, status: action === "keep" ? "keeping" : "discarding", errorCode: null }
            : item,
        ),
      }));
      try {
        const result = await resolveClientDecision({
          apiBase: options.apiBase,
          importId: state.importId,
          decision,
          action,
        });
        setState((current) => ({
          ...current,
          outcome: mergeDecisionOutcome(current.outcome, result.outcome),
          decisions: mergeDecisionReferences(current.decisions, result.outcome.decisions ?? [result.decision]),
        }));
      } catch (failure) {
        const code = normalizeClientErrorCode(failure instanceof Error && "code" in failure ? failure.code : null);
        setState((current) => ({
          ...current,
          decisions: current.decisions.map((item) =>
            item.decisionId === decisionId ? { ...item, status: "error", errorCode: code } : item,
          ),
        }));
      } finally {
        resolvingDecisions.current.delete(decisionId);
      }
    },
    [options.apiBase, options.decisionCapability, state.decisions, state.importId],
  );

  return {
    ...state,
    busy: state.stage === "reading" || state.stage === "recognizing" || state.stage === "saving",
    run,
    cancel,
    reset,
    resolveDecision,
  };
}
