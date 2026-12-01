import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { URL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { createTextBatches } from "../src/lib/pdf-processing/batching.ts";
import { calculateCostNanoUsd } from "../src/lib/pdf-processing/budget.ts";
import { dispatchWithSpendingControl } from "../src/lib/pdf-processing/import-state.ts";
import { batchFromManifest } from "../src/lib/pdf-processing/manifest.ts";
import { createValidationService } from "../src/lib/pdf-processing/service.ts";
import { verifyIsolatedDbProject, isolatedSupabaseEnv } from "./pdf-processing-db-runner.mjs";
import { probeRecipeFilterPerformance } from "./recipe-filter-performance.mjs";

// Deliberately refuse direct execution against the developer's paid-usage ledger.
const isolated = verifyIsolatedDbProject(process.env);

function supabase(...args) {
  return execFileSync("npx", ["--no-install", "supabase", "--workdir", isolated.workdir, ...args], {
    cwd: new URL("..", import.meta.url),
    env: isolatedSupabaseEnv(isolated.projectId),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const local = JSON.parse(supabase("status", "-o", "json"));
const url = local.API_URL;
assert.equal(url, `http://127.0.0.1:${isolated.apiPort}`, "Refusing a non-isolated API endpoint");
const databaseUrl = new URL(local.DB_URL);
assert.equal(databaseUrl.hostname, "127.0.0.1", "Refusing a non-local database");
assert.equal(databaseUrl.port, String(isolated.dbPort), "Refusing a non-isolated database port");
const publicKey = local.PUBLISHABLE_KEY ?? local.ANON_KEY;
const secretKey = local.SECRET_KEY ?? local.SERVICE_ROLE_KEY;
if (!url || !publicKey || !secretKey) throw new Error("Local Supabase status did not expose test credentials");

const admin = () => createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
const publicClient = () => createClient(url, publicKey, { auth: { persistSession: false, autoRefreshToken: false } });
const digest = (letter) => letter.repeat(64);
const pricing = {
  provider: "local-test",
  model: "none",
  inputNanoUsdPerMillionTokens: 1,
  outputNanoUsdPerMillionTokens: 1,
};

async function createUser(email) {
  const password = `Local-test-${randomUUID()}!`;
  const { data, error } = await admin().auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(error);
  return { id: data.user.id, email, password };
}

function request(ownerId, overrides = {}) {
  return {
    p_owner_id: ownerId,
    p_import_id: randomUUID(),
    p_batch_index: 0,
    p_file_fingerprint: digest("f"),
    p_manifest_digest: digest("m"),
    p_input_digest: digest("i"),
    p_core_page_start: 1,
    p_core_page_end: 1,
    p_maximum_cost_nano_usd: 1,
    p_pricing_snapshot: pricing,
    p_expires_at: "2099-01-01T00:00:00Z",
    p_accounting_time: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

async function reserve(client, payload) {
  return client.rpc("reserve_pdf_batch", payload);
}

async function scope(key) {
  const { data, error } = await admin().rpc("get_pdf_budget_scope", { p_scope_key: key });
  assert.ifError(error);
  assert.equal(data.length, 1);
  return Object.fromEntries(
    Object.entries(data[0]).map(([name, value]) => [
      name,
      typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value,
    ]),
  );
}

async function internalImportId(ownerId, clientImportId) {
  const { data, error } = await admin().rpc("pdf_import_internal_id", {
    p_owner_id: ownerId,
    p_client_import_id: clientImportId,
  });
  assert.ifError(error);
  assert.match(data, /^[0-9a-f-]{36}$/u);
  return data;
}

async function importScope(ownerId, clientImportId) {
  return scope(`import:${await internalImportId(ownerId, clientImportId)}`);
}

const owner = await createUser(`pdf-owner-${randomUUID()}@example.test`);
const otherOwner = await createUser(`pdf-other-${randomUUID()}@example.test`);

test("accounting RPCs reject public and authenticated browser clients", async () => {
  const payload = request(owner.id);
  const usage = {
    p_owner_id: owner.id,
    p_reservation_id: randomUUID(),
    p_usage_report_id: randomUUID(),
    p_actual_cost_nano_usd: 1,
    p_input_tokens: 1,
    p_output_tokens: 1,
    p_output_digest: digest("o"),
  };
  const anonymousClient = publicClient();
  const anonymous = await reserve(anonymousClient, payload);
  assert.ok(anonymous.error);
  assert.ok((await anonymousClient.rpc("reconcile_pdf_usage", usage)).error);

  const signedIn = publicClient();
  const login = await signedIn.auth.signInWithPassword({ email: owner.email, password: owner.password });
  assert.ifError(login.error);
  const authenticated = await reserve(signedIn, payload);
  assert.ok(authenticated.error);
  assert.ok((await signedIn.rpc("reconcile_pdf_usage", usage)).error);
});

test("pricing rounds each token class upward to integer nano-USD", () => {
  assert.equal(
    calculateCostNanoUsd(
      { inputTokens: 1, outputTokens: 1 },
      { provider: "test", model: "test", inputNanoUsdPerMillionTokens: 1, outputNanoUsdPerMillionTokens: 1 },
    ),
    2,
  );
});

test("near-limit admission is atomic and duplicate batches never claim twice", async () => {
  const importId = randomUUID();
  const base = request(owner.id, {
    p_import_id: importId,
    p_maximum_cost_nano_usd: 450_000_000,
    p_expires_at: "2026-01-02T00:00:00Z",
  });
  const first = await reserve(admin(), base);
  assert.ifError(first.error);
  assert.equal(first.data[0].claimed, true);

  const [left, right] = await Promise.all([
    reserve(admin(), { ...base, p_batch_index: 1, p_input_digest: digest("a"), p_maximum_cost_nano_usd: 50_000_000 }),
    reserve(admin(), { ...base, p_batch_index: 2, p_input_digest: digest("b"), p_maximum_cost_nano_usd: 50_000_000 }),
  ]);
  assert.equal([left, right].filter((result) => !result.error).length, 1);
  assert.equal([left, right].filter((result) => result.error).length, 1);

  const duplicate = await reserve(admin(), base);
  assert.ifError(duplicate.error);
  assert.equal(duplicate.data[0].claimed, false);
  assert.equal(duplicate.data[0].attempt_id, first.data[0].attempt_id);

  const importBudgetScope = await importScope(owner.id, importId);
  assert.equal(importBudgetScope.limit_nano_usd, 500_000_000);
  assert.equal(importBudgetScope.held_nano_usd, 500_000_000);

  const state = await admin().rpc("get_pdf_import_state", { p_owner_id: otherOwner.id, p_import_id: importId });
  assert.ifError(state.error);
  assert.deepEqual(state.data, []);
});

test("usage reconciliation is exactly once and stays in the reserved UTC period", async () => {
  const importId = randomUUID();
  const admitted = await reserve(
    admin(),
    request(owner.id, {
      p_import_id: importId,
      p_maximum_cost_nano_usd: 100_000_000,
      p_accounting_time: "2026-01-31T23:59:59.999Z",
      p_expires_at: "2026-02-01T00:00:01Z",
    }),
  );
  assert.ifError(admitted.error);
  const reservationId = admitted.data[0].reservation_id;
  const reportId = randomUUID();
  const report = {
    p_owner_id: owner.id,
    p_reservation_id: reservationId,
    p_usage_report_id: reportId,
    p_actual_cost_nano_usd: 25_000_000,
    p_input_tokens: 100,
    p_output_tokens: 20,
    p_output_digest: digest("o"),
  };

  const first = await admin().rpc("reconcile_pdf_usage", report);
  assert.ifError(first.error);
  assert.equal(first.data, true);
  const duplicate = await admin().rpc("reconcile_pdf_usage", report);
  assert.ifError(duplicate.error);
  assert.equal(duplicate.data, false);
  const secondReport = await admin().rpc("reconcile_pdf_usage", { ...report, p_usage_report_id: randomUUID() });
  assert.ok(secondReport.error);

  const january = await scope("month:2026-01");
  assert.equal(january.limit_nano_usd, 10_000_000_000);
  assert.ok(january.spent_nano_usd >= 25_000_000);

  const februaryAdmission = await reserve(
    admin(),
    request(owner.id, {
      p_accounting_time: "2026-02-01T00:00:00Z",
    }),
  );
  assert.ifError(februaryAdmission.error);
  const february = await scope("month:2026-02");
  assert.equal(february.period_start, "2026-02-01T00:00:00+00:00");
  assert.equal(february.period_end, "2026-03-01T00:00:00+00:00");

  const global = await scope("f01");
  assert.equal(global.limit_nano_usd, 7_000_000_000);
});

test("expiry, timeout, crash and cancellation never free a dispatch-claimed reservation", async () => {
  const importId = randomUUID();
  const admitted = await reserve(
    admin(),
    request(owner.id, {
      p_import_id: importId,
      p_maximum_cost_nano_usd: 10,
      p_accounting_time: "2031-01-01T00:00:00Z",
      p_expires_at: "2031-01-01T00:00:01Z",
    }),
  );
  assert.ifError(admitted.error);
  const reservationId = admitted.data[0].reservation_id;
  const before = await importScope(owner.id, importId);

  const closed = await admin().rpc("close_expired_pdf_import", {
    p_owner_id: owner.id,
    p_import_id: importId,
    p_accounting_time: "2031-01-02T00:00:00Z",
  });
  assert.ifError(closed.error);
  assert.equal(closed.data, true);

  const release = await admin().rpc("release_pdf_reservation", {
    p_owner_id: owner.id,
    p_reservation_id: reservationId,
  });
  assert.ok(release.error);

  const after = await importScope(owner.id, importId);
  assert.equal(after.held_nano_usd, before.held_nano_usd);
  assert.equal(after.held_nano_usd, 10);
});

test("ledger accepts pages 113 through 115 and rejects page 116 without reserving budget", async () => {
  const pageOwner = await createUser(`pdf-pages-${randomUUID()}@example.test`);
  const allowed = request(pageOwner.id, {
    p_core_page_start: 113,
    p_core_page_end: 115,
    p_accounting_time: "2032-01-01T00:00:00Z",
  });
  const accepted = await reserve(admin(), allowed);
  assert.ifError(accepted.error);
  assert.equal(accepted.data[0].claimed, true);

  const acceptedState = await admin().rpc("get_pdf_import_state", {
    p_owner_id: pageOwner.id,
    p_import_id: allowed.p_import_id,
  });
  assert.ifError(acceptedState.error);
  assert.equal(acceptedState.data[0].batches[0].corePageStart, 113);
  assert.equal(acceptedState.data[0].batches[0].corePageEnd, 115);
  const budgetBefore = await scope("f01");

  for (const pageStart of [113, 116]) {
    const invalid = request(pageOwner.id, {
      p_core_page_start: pageStart,
      p_core_page_end: 116,
      p_accounting_time: "2032-01-01T00:00:00Z",
    });
    const rejected = await reserve(admin(), invalid);
    assert.ok(rejected.error);
    assert.equal(rejected.error.message, "invalid reservation");
    const rejectedState = await admin().rpc("get_pdf_import_state", {
      p_owner_id: pageOwner.id,
      p_import_id: invalid.p_import_id,
    });
    assert.ifError(rejectedState.error);
    assert.deepEqual(rejectedState.data, []);
  }
  assert.deepEqual(await scope("f01"), budgetBefore);
});

test("browser clients cannot call the rate-limit reconciliation", async () => {
  const payload = { p_owner_id: owner.id, p_reservation_id: randomUUID(), p_usage_report_id: randomUUID() };
  const anonymousClient = publicClient();
  assert.ok((await anonymousClient.rpc("reconcile_pdf_rate_limited", payload)).error);
  const signedIn = publicClient();
  const login = await signedIn.auth.signInWithPassword({ email: owner.email, password: owner.password });
  assert.ifError(login.error);
  assert.ok((await signedIn.rpc("reconcile_pdf_rate_limited", payload)).error);
});

test("a 429 is reconciled at zero once, frees the hold, and admits exactly one new reservation", async () => {
  const base = request(owner.id, {
    p_maximum_cost_nano_usd: 100,
    p_accounting_time: "2033-01-01T00:00:00Z",
    p_expires_at: "2099-01-01T00:00:00Z",
  });
  const first = await reserve(admin(), base);
  assert.ifError(first.error);
  const firstReservation = first.data[0].reservation_id;
  const importKey = `import:${await internalImportId(owner.id, base.p_import_id)}`;
  const before = await scope(importKey);
  assert.equal(before.held_nano_usd, 100);

  const zero = { p_owner_id: owner.id, p_reservation_id: firstReservation, p_usage_report_id: randomUUID() };
  const otherOwnerAttempt = await admin().rpc("reconcile_pdf_rate_limited", { ...zero, p_owner_id: otherOwner.id });
  assert.ok(otherOwnerAttempt.error);
  const reconciled = await admin().rpc("reconcile_pdf_rate_limited", zero);
  assert.ifError(reconciled.error);
  assert.equal(reconciled.data, true);
  const repeated = await admin().rpc("reconcile_pdf_rate_limited", zero);
  assert.ifError(repeated.error);
  assert.equal(repeated.data, false);
  assert.ok((await admin().rpc("reconcile_pdf_rate_limited", { ...zero, p_usage_report_id: randomUUID() })).error);
  const after = await scope(importKey);
  assert.equal(after.held_nano_usd, 0);
  assert.equal(after.spent_nano_usd, before.spent_nano_usd);

  const state = await admin().rpc("get_pdf_import_state", { p_owner_id: owner.id, p_import_id: base.p_import_id });
  assert.ifError(state.error);
  assert.equal(state.data[0].batches[0].status, "rate-limited");
  assert.equal(state.data[0].batches[0].reservationState, "rate-limited");

  const retry = await reserve(admin(), base);
  assert.ifError(retry.error);
  assert.equal(retry.data[0].claimed, true);
  assert.notEqual(retry.data[0].reservation_id, firstReservation);
  assert.equal((await scope(importKey)).held_nano_usd, 100);
  const duplicate = await reserve(admin(), base);
  assert.ifError(duplicate.error);
  assert.equal(duplicate.data[0].claimed, false);
  assert.equal(duplicate.data[0].reservation_id, retry.data[0].reservation_id);

  // The second 429 also reconciles at zero, but no third reservation is admitted.
  const second = await admin().rpc("reconcile_pdf_rate_limited", {
    p_owner_id: owner.id,
    p_reservation_id: retry.data[0].reservation_id,
    p_usage_report_id: randomUUID(),
  });
  assert.ifError(second.error);
  assert.equal(second.data, true);
  const third = await reserve(admin(), base);
  assert.ifError(third.error);
  assert.equal(third.data[0].claimed, false);
  assert.equal((await scope(importKey)).held_nano_usd, 0);
  assert.equal((await scope(importKey)).spent_nano_usd, before.spent_nano_usd);
});

test("zero-cost reconciliation applies only to dispatch-claimed reservations", async () => {
  const usageImport = request(owner.id, { p_maximum_cost_nano_usd: 100, p_accounting_time: "2034-01-01T00:00:00Z" });
  const admitted = await reserve(admin(), usageImport);
  assert.ifError(admitted.error);
  const reservationId = admitted.data[0].reservation_id;
  const usage = await admin().rpc("reconcile_pdf_usage", {
    p_owner_id: owner.id,
    p_reservation_id: reservationId,
    p_usage_report_id: randomUUID(),
    p_actual_cost_nano_usd: 40,
    p_input_tokens: 10,
    p_output_tokens: 5,
    p_output_digest: digest("o"),
  });
  assert.ifError(usage.error);
  const importKey = `import:${await internalImportId(owner.id, usageImport.p_import_id)}`;
  const before = await scope(importKey);
  const rejected = await admin().rpc("reconcile_pdf_rate_limited", {
    p_owner_id: owner.id,
    p_reservation_id: reservationId,
    p_usage_report_id: randomUUID(),
  });
  assert.ok(rejected.error);
  assert.deepEqual(await scope(importKey), before);
  const retry = await reserve(admin(), usageImport);
  assert.ifError(retry.error);
  assert.equal(retry.data[0].claimed, false);

  const expiredImport = request(owner.id, {
    p_maximum_cost_nano_usd: 10,
    p_accounting_time: "2035-01-01T00:00:00Z",
    p_expires_at: "2035-01-01T00:00:01Z",
  });
  const expired = await reserve(admin(), expiredImport);
  assert.ifError(expired.error);
  const closed = await admin().rpc("close_expired_pdf_import", {
    p_owner_id: owner.id,
    p_import_id: expiredImport.p_import_id,
    p_accounting_time: "2035-01-02T00:00:00Z",
  });
  assert.ifError(closed.error);
  // A rate-limit reconcile after closing frees the hold but never reopens the closed import.
  const zero = await admin().rpc("reconcile_pdf_rate_limited", {
    p_owner_id: owner.id,
    p_reservation_id: expired.data[0].reservation_id,
    p_usage_report_id: randomUUID(),
  });
  assert.ifError(zero.error);
  const reopened = await reserve(admin(), { ...expiredImport, p_accounting_time: "2035-01-01T00:00:00.5Z" });
  assert.ifError(reopened.error);
  assert.equal(reopened.data[0].claimed, false);
});

const sha = () => randomUUID().replaceAll("-", "").repeat(2);
const textItem = (page, itemIndex, text, y) => ({
  anchor: { page, itemIndex },
  text,
  transform: [10, 0, 0, 10, 50, y],
  width: 80,
  height: 10,
  direction: "ltr",
  hasEOL: true,
});
function sourceDocument(fingerprint, filename) {
  return {
    source: { version: 1, sha256: fingerprint, filename, byteLength: 1000, pageCount: 2 },
    pages: [
      {
        page: 1,
        width: 600,
        height: 800,
        rotation: 0,
        items: [
          textItem(1, 0, "Pancakes", 700),
          textItem(1, 1, "100 g flour", 600),
          textItem(1, 2, "Mix and fry.", 500),
        ],
      },
      {
        page: 2,
        width: 600,
        height: 800,
        rotation: 0,
        items: [textItem(2, 0, "Soup", 700), textItem(2, 1, "200 ml water", 600)],
      },
    ],
  };
}
const modelRecipes = {
  1: {
    version: 2,
    sourceStart: { page: 1, itemIndex: 0 },
    pages: [1],
    title: "Pancakes",
    category: "breakfast",
    sourceCategory: null,
    ingredientGroups: [
      { label: null, ingredients: [{ name: "flour", quantity: "100", unit: "g", sourceText: "100 g flour" }] },
    ],
    instructions: ["Mix and fry."],
    servings: null,
    footnotes: [],
    missingFieldReasons: [],
  },
  // Incomplete: no preparation in the source. It must never enter the collection.
  2: {
    version: 2,
    sourceStart: { page: 2, itemIndex: 0 },
    pages: [2],
    title: "Soup",
    category: "lunch",
    sourceCategory: null,
    ingredientGroups: [
      { label: null, ingredients: [{ name: "water", quantity: "200", unit: "ml", sourceText: "200 ml water" }] },
    ],
    instructions: [],
    servings: null,
    footnotes: [],
    missingFieldReasons: [{ code: "missing-instructions", fieldPath: "instructions" }],
  },
};
// Mocked provider behind the real reservation/dispatch/reconciliation ledger: no network, no paid call.
function mockRecognize({ fail = false, calls = [], title } = {}) {
  return (options) => {
    calls.push(options.batch.index);
    return dispatchWithSpendingControl({
      state: options.state,
      reservation: { ...options.reservation, maximumCostNanoUsd: 1000, pricing },
      dispatch: async () => {
        if (fail) throw new Error("provider-transport-error");
        return {
          value: {
            recipes: options.batch.corePages
              .map((page) => modelRecipes[page])
              .filter(Boolean)
              .map((recipe) => (title ? { ...recipe, title } : recipe)),
          },
          usage: { inputTokens: 10, outputTokens: 10 },
          outputDigest: digest("o"),
          reportId: randomUUID(),
        };
      },
    });
  };
}
function service(ownerId, options = {}, channel = "evaluation") {
  const { client = admin(), ...recognizeOptions } = options;
  return createValidationService({
    client,
    ownerId,
    channel,
    apiKey: "unused-test-key",
    prepareBatches: async (source, pages) => createTextBatches(source, pages, { corePagesPerBatch: 1 }),
    recognize: mockRecognize(recognizeOptions),
  });
}
const roundTrip = (value) => JSON.parse(JSON.stringify(value));
// The browser chooses the import id before sending the text (idempotency key).
const createBody = (document, importId = randomUUID()) => roundTrip({ importId, ...document });
// Drives the same request bodies the browser panel sends.
async function processAll(svc, document) {
  const created = roundTrip(await svc.createImport(createBody(document)));
  const candidates = [];
  for (const entry of created.manifest.batches) {
    const batch = batchFromManifest(document.source, document.pages, entry);
    const result = roundTrip(await svc.processBatch(created.importId, roundTrip(batch)));
    candidates.push(...result.candidates);
  }
  const body = {
    manifestDigest: created.manifestDigest,
    candidates: candidates.map(({ batchIndex, candidateIndex, candidate }) => ({
      batchIndex,
      candidateIndex,
      candidate,
    })),
  };
  return { created, candidates, body };
}
async function signedIn(user) {
  const client = publicClient();
  const login = await client.auth.signInWithPassword({ email: user.email, password: user.password });
  assert.ifError(login.error);
  return client;
}
async function ownRecipes(user) {
  const { data, error } = await (await signedIn(user)).from("recipes").select("*").order("source_start_page");
  assert.ifError(error);
  return data;
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function orderedRpcClient(waitForRpc, waitFor, completed) {
  const client = admin();
  return {
    async rpc(name, parameters) {
      if (name === waitForRpc && waitFor) await waitFor;
      const result = await client.rpc(name, parameters);
      if (name === waitForRpc && completed) completed();
      return result;
    },
  };
}

function canonicalProductOutcome(status) {
  const outcome = status.outcome ?? {};
  return {
    status: status.status,
    saved: outcome.saved ?? 0,
    alreadySaved: outcome.alreadySaved ?? 0,
    pending: outcome.pending ?? 0,
    savedIds: outcome.savedIds ?? [],
    existingIds: outcome.existingIds ?? [],
    kept: outcome.kept ?? 0,
    discarded: outcome.discarded ?? 0,
    decisions: outcome.decisions ?? [],
  };
}

async function assertProductRaceState(user, svc, importId, responses) {
  const status = await svc.status(importId);
  const expected = canonicalProductOutcome(status);
  for (const response of responses) assert.deepEqual(response, expected);
  const recipes = await ownRecipes(user);
  const decisions = await admin().rpc("get_pdf_product_decisions", {
    p_owner_id: user.id,
    p_import_id: importId,
  });
  assert.ifError(decisions.error);
  if (status.status === "committed") {
    assert.equal(recipes.length, 1);
    assert.equal(decisions.data.length, 1);
    assert.deepEqual(
      expected.savedIds,
      recipes.map((recipe) => recipe.id),
    );
    assert.deepEqual(
      expected.decisions.map((decision) => decision.decisionId),
      decisions.data.map((decision) => decision.decision_id),
    );
  } else {
    assert.equal(status.status, "cancelled");
    assert.deepEqual(recipes, []);
    assert.deepEqual(decisions.data, []);
    assert.deepEqual([expected.saved, expected.alreadySaved, expected.pending], [0, 0, 0]);
  }
}
function sql(statement) {
  return supabase("db", "query", "--db-url", local.DB_URL, statement);
}

function seedReadableRecipe({ id, importId, ownerId, fingerprint, title, createdAt, sourceStartPage = 1 }) {
  sql(`
    insert into public.pdf_imports (
      id, client_import_id, owner_id, channel, file_fingerprint, manifest_digest, status, expires_at, source_filename
    ) values (
      '${importId}', '${importId}', '${ownerId}', 'product', '${fingerprint}', '${digest("m")}', 'committed',
      '2099-01-01T00:00:00Z', 'owner-read-fixture.pdf'
    );
  `);
  sql(`
    insert into public.recipes (
      id, owner_id, file_fingerprint, source_start_page, source_start_item, import_id, source_filename,
      source_pages, title, category, ingredient_groups, instructions, created_at, updated_at
    ) values (
      '${id}', '${ownerId}', '${fingerprint}', ${sourceStartPage}, 0, '${importId}', 'owner-read-fixture.pdf',
      array[${sourceStartPage}], '${title}', 'lunch',
      '[{"label":null,"ingredients":[{"name":"water","quantity":"200","unit":"ml","sourceText":"200 ml water"}]}]'::jsonb,
      '["Mix and serve."]'::jsonb, '${createdAt}', '${createdAt}'
    );
  `);
}

function seedSearchRecipe({ ingredientNames, category = "lunch", ...recipe }) {
  seedReadableRecipe(recipe);
  const ingredientGroups = [
    {
      label: null,
      ingredients: ingredientNames.map((name) => ({ name, quantity: null, unit: null, sourceText: name })),
    },
  ];
  const encodedGroups = JSON.stringify(ingredientGroups).replaceAll("'", "''");
  sql(`update public.recipes
    set category = '${category}', ingredient_groups = '${encodedGroups}'::jsonb
    where id = '${recipe.id}'`);
}

async function productDecisionFixture(
  user,
  fingerprint = sha(),
  filename = "decisions.pdf",
  transformIncomplete = (candidate) => candidate,
) {
  const svc = service(user.id, {}, "product");
  const processed = await processAll(svc, sourceDocument(fingerprint, filename));
  const stored = await admin().rpc("get_pdf_import", {
    p_owner_id: user.id,
    p_import_id: processed.created.importId,
    p_channel: "product",
  });
  assert.ifError(stored.error);
  const recorded = stored.data[0].results.flatMap((result) =>
    result.candidates.map((candidate) => ({
      batchIndex: result.batchIndex,
      candidateIndex: candidate.candidateIndex,
      digest: candidate.digest,
    })),
  );
  const complete = processed.candidates.find((candidate) => candidate.status === "complete");
  const incomplete = processed.candidates.find((candidate) => candidate.status === "incomplete");
  assert.ok(complete);
  assert.ok(incomplete);
  const canonicalIncomplete = transformIncomplete(roundTrip(incomplete.candidate));
  const completeDigest = recorded.find(
    (candidate) => candidate.batchIndex === complete.batchIndex && candidate.candidateIndex === complete.candidateIndex,
  )?.digest;
  assert.ok(completeDigest);
  const decisionId = randomUUID();
  const decisionDigest = digest("d");
  const finalized = await admin().rpc("finalize_pdf_product_import", {
    p_owner_id: user.id,
    p_import_id: processed.created.importId,
    p_manifest_digest: processed.created.manifestDigest,
    p_submitted: recorded,
    p_recipes: [
      {
        batchIndex: complete.batchIndex,
        candidateIndex: complete.candidateIndex,
        digest: completeDigest,
        sourceStartPage: complete.candidate.sourceStart.page,
        sourceStartItem: complete.candidate.sourceStart.itemIndex,
        pages: complete.candidate.pages,
        title: complete.candidate.title,
        category: complete.candidate.category,
        sourceCategory: complete.candidate.sourceCategory,
        ingredientGroups: complete.candidate.ingredientGroups,
        instructions: complete.candidate.instructions,
        servings: complete.candidate.servings,
        footnotes: complete.candidate.footnotes,
      },
    ],
    p_decisions: [
      {
        decisionId,
        sourceStartPage: canonicalIncomplete.sourceStart.page,
        sourceStartItem: canonicalIncomplete.sourceStart.itemIndex,
        digest: decisionDigest,
        missingReasonCodes: canonicalIncomplete.missingFieldReasons.map((reason) => reason.code),
      },
    ],
  });
  assert.ifError(finalized.error);
  return {
    ...processed,
    decisionId,
    decisionDigest,
    incomplete: canonicalIncomplete,
    outcome: finalized.data[0],
  };
}

test("browser roles cannot call finalization RPCs or mutate recipes", async () => {
  const user = await createUser(`pdf-recipes-browser-${randomUUID()}@example.test`);
  const client = await signedIn(user);
  for (const caller of [publicClient(), client]) {
    for (const [name, parameters] of [
      ["create_pdf_validation_import", { p_owner_id: user.id, p_import_id: randomUUID() }],
      ["create_pdf_import", { p_owner_id: user.id, p_import_id: randomUUID(), p_channel: "product" }],
      ["record_pdf_batch_result", { p_owner_id: user.id, p_import_id: randomUUID() }],
      [
        "finalize_pdf_validation_import",
        {
          p_owner_id: user.id,
          p_import_id: randomUUID(),
          p_manifest_digest: digest("m"),
          p_submitted: [],
          p_recipes: [],
        },
      ],
      ["cancel_pdf_validation_import", { p_owner_id: user.id, p_import_id: randomUUID() }],
      ["get_pdf_validation_import", { p_owner_id: user.id, p_import_id: randomUUID() }],
      ["get_pdf_import", { p_owner_id: user.id, p_import_id: randomUUID(), p_channel: "product" }],
      ["pdf_import_internal_id", { p_owner_id: user.id, p_client_import_id: randomUUID() }],
      ["finalize_pdf_product_import", { p_owner_id: user.id, p_import_id: randomUUID() }],
      ["resolve_pdf_product_decision", { p_owner_id: user.id, p_import_id: randomUUID() }],
      ["get_pdf_product_decisions", { p_owner_id: user.id, p_import_id: randomUUID() }],
      [
        "update_owned_recipe",
        {
          p_owner_id: user.id,
          p_recipe_id: randomUUID(),
          p_expected_updated_at: "2026-11-24T08:00:00.000Z",
          p_title: "x",
          p_ingredient_groups: [],
          p_instructions: [],
          p_current_missing_reason_codes: [],
        },
      ],
    ])
      assert.ok((await caller.rpc(name, parameters)).error, name);
    const insert = await caller.from("recipes").insert({
      owner_id: user.id,
      file_fingerprint: sha(),
      source_start_page: 1,
      source_start_item: 0,
      import_id: randomUUID(),
      source_filename: "x.pdf",
      source_pages: [1],
      title: "x",
      category: "lunch",
      ingredient_groups: [{}],
      instructions: ["x"],
    });
    assert.ok(insert.error);
    assert.ok((await caller.from("pdf_incomplete_recipe_decisions").select("*")).error);
  }
});

test("service role atomically edits only owner-mutable recipe fields", async () => {
  const user = await createUser(`pdf-recipe-edit-${randomUUID()}@example.test`);
  const recipeId = randomUUID();
  const importId = randomUUID();
  const fingerprint = sha();
  const createdAt = "2026-11-24T08:00:00.000Z";
  seedReadableRecipe({
    id: recipeId,
    importId,
    ownerId: user.id,
    fingerprint,
    title: "Pancakes",
    createdAt,
  });
  const [before] = await ownRecipes(user);
  const ingredientGroups = [
    {
      label: "Batter",
      ingredients: [{ name: "oat milk", quantity: null, unit: null, sourceText: "oat milk" }],
    },
  ];
  const instructions = ["Whisk the batter.", "Cook until golden."];
  const client = await signedIn(user);
  const beforeSearch = await client.rpc("search_recipes", { p_category: "lunch", p_ingredient: "water" });
  assert.ifError(beforeSearch.error);
  assert.deepEqual(
    beforeSearch.data.map((recipe) => recipe.title),
    ["Pancakes"],
  );

  const updated = await admin().rpc("update_owned_recipe", {
    p_owner_id: user.id,
    p_recipe_id: recipeId,
    p_expected_updated_at: before.updated_at,
    p_title: "Oat pancakes",
    p_ingredient_groups: ingredientGroups,
    p_instructions: instructions,
    p_current_missing_reason_codes: [],
  });

  assert.ifError(updated.error);
  assert.equal(updated.data.length, 1);
  assert.equal(updated.data[0].recipe_id, recipeId);
  assert.notEqual(updated.data[0].updated_at, before.updated_at);
  const [after] = await ownRecipes(user);
  assert.equal(after.title, "Oat pancakes");
  assert.deepEqual(after.ingredient_groups, ingredientGroups);
  assert.deepEqual(after.instructions, instructions);
  assert.deepEqual(after.current_missing_reason_codes, []);
  const staleSearch = await client.rpc("search_recipes", { p_category: "lunch", p_ingredient: "water" });
  assert.ifError(staleSearch.error);
  assert.deepEqual(staleSearch.data, []);
  const refreshedSearch = await client.rpc("search_recipes", { p_category: "lunch", p_ingredient: "oat milk" });
  assert.ifError(refreshedSearch.error);
  assert.deepEqual(
    refreshedSearch.data.map((recipe) => recipe.title),
    ["Oat pancakes"],
  );
  for (const immutable of [
    "id",
    "owner_id",
    "file_fingerprint",
    "source_start_page",
    "source_start_item",
    "import_id",
    "source_filename",
    "source_pages",
    "category",
    "source_category",
    "servings",
    "footnotes",
    "created_at",
    "incomplete_at_import",
    "import_missing_reason_codes",
    "kept_from_decision_id",
  ])
    assert.deepEqual(after[immutable], before[immutable], immutable);
});

test("owner scope and row locking reject neutral, stale, and concurrent recipe edits", async () => {
  const user = await createUser(`pdf-recipe-edit-lock-${randomUUID()}@example.test`);
  const other = await createUser(`pdf-recipe-edit-lock-other-${randomUUID()}@example.test`);
  const recipeId = randomUUID();
  seedReadableRecipe({
    id: recipeId,
    importId: randomUUID(),
    ownerId: user.id,
    fingerprint: sha(),
    title: "Original",
    createdAt: "2026-11-24T08:05:00.000Z",
  });
  const [before] = await ownRecipes(user);
  const edit = (overrides = {}) => ({
    p_owner_id: user.id,
    p_recipe_id: recipeId,
    p_expected_updated_at: before.updated_at,
    p_title: "First writer",
    p_ingredient_groups: before.ingredient_groups,
    p_instructions: before.instructions,
    p_current_missing_reason_codes: before.current_missing_reason_codes,
    ...overrides,
  });

  const foreign = await admin().rpc("update_owned_recipe", edit({ p_owner_id: other.id }));
  const missing = await admin().rpc("update_owned_recipe", edit({ p_recipe_id: randomUUID() }));
  assert.equal(foreign.error?.message, "recipe not found");
  assert.equal(missing.error?.message, "recipe not found");
  assert.equal((await ownRecipes(user))[0].title, "Original");

  const raced = await Promise.all([
    admin().rpc("update_owned_recipe", edit({ p_title: "First writer" })),
    admin().rpc("update_owned_recipe", edit({ p_title: "Second writer" })),
  ]);
  assert.equal(raced.filter((result) => result.error === null).length, 1);
  assert.deepEqual(
    raced.filter((result) => result.error).map((result) => result.error.message),
    ["recipe conflict"],
  );
  const [afterRace] = await ownRecipes(user);
  assert.ok(["First writer", "Second writer"].includes(afterRace.title));

  const stale = await admin().rpc("update_owned_recipe", edit({ p_title: "Stale overwrite" }));
  assert.equal(stale.error?.message, "recipe conflict");
  assert.equal((await ownRecipes(user))[0].title, afterRace.title);
});

test("recipe edits enforce structural and omission constraints atomically", async () => {
  const user = await createUser(`pdf-recipe-edit-shape-${randomUUID()}@example.test`);
  const recipeId = randomUUID();
  seedReadableRecipe({
    id: recipeId,
    importId: randomUUID(),
    ownerId: user.id,
    fingerprint: sha(),
    title: "Original",
    createdAt: "2026-11-24T08:10:00.000Z",
  });
  const [before] = await ownRecipes(user);
  const edit = (overrides = {}) => ({
    p_owner_id: user.id,
    p_recipe_id: recipeId,
    p_expected_updated_at: before.updated_at,
    p_title: before.title,
    p_ingredient_groups: before.ingredient_groups,
    p_instructions: before.instructions,
    p_current_missing_reason_codes: before.current_missing_reason_codes,
    ...overrides,
  });

  for (const invalid of [
    { p_ingredient_groups: { ingredients: [] } },
    { p_instructions: [""] },
    { p_title: null, p_current_missing_reason_codes: ["missing-title"] },
  ]) {
    const rejected = await admin().rpc("update_owned_recipe", edit(invalid));
    assert.ok(rejected.error);
    assert.deepEqual(await ownRecipes(user), [before]);
  }

  const semanticCodes = ["missing-ingredient-content", "missing-variant-content", "missing-continuation"];
  const semantic = await admin().rpc("update_owned_recipe", edit({ p_current_missing_reason_codes: semanticCodes }));
  assert.ifError(semantic.error);
  assert.deepEqual((await ownRecipes(user))[0].current_missing_reason_codes, semanticCodes);
});

test("authenticated recipe list and detail reads stay owner-scoped and deterministically ordered", async () => {
  const reader = await createUser(`recipe-reader-${randomUUID()}@example.test`);
  const foreignOwner = await createUser(`recipe-reader-foreign-${randomUUID()}@example.test`);
  const ownIds = [
    "10000000-0000-4000-8000-000000000001",
    "10000000-0000-4000-8000-000000000002",
    "10000000-0000-4000-8000-000000000003",
  ];
  const ownRows = [
    { id: ownIds[1], title: "Tie second", createdAt: "2040-01-02T00:00:00Z", sourceStartPage: 2 },
    { id: ownIds[0], title: "Tie first", createdAt: "2040-01-02T00:00:00Z", sourceStartPage: 1 },
    { id: ownIds[2], title: "Older", createdAt: "2040-01-01T00:00:00Z", sourceStartPage: 3 },
  ];
  for (const [index, row] of ownRows.entries())
    seedReadableRecipe({
      ...row,
      importId: `20000000-0000-4000-8000-00000000000${index + 1}`,
      ownerId: reader.id,
      fingerprint: String(index + 1).repeat(64),
    });
  const foreignId = "30000000-0000-4000-8000-000000000001";
  seedReadableRecipe({
    id: foreignId,
    importId: "40000000-0000-4000-8000-000000000001",
    ownerId: foreignOwner.id,
    fingerprint: "f".repeat(64),
    title: "Foreign secret title",
    createdAt: "2040-01-03T00:00:00Z",
  });

  const client = await signedIn(reader);
  const listed = await client
    .from("recipes")
    .select("id,title,created_at")
    .order("created_at", { ascending: false })
    .order("id", { ascending: true });
  assert.ifError(listed.error);
  assert.deepEqual(
    listed.data.map((row) => row.id),
    ownIds,
  );
  assert.equal(
    listed.data.some((row) => row.title === "Foreign secret title"),
    false,
  );

  const ownDetail = await client.from("recipes").select("id,title,source_filename").eq("id", ownIds[0]).maybeSingle();
  assert.ifError(ownDetail.error);
  assert.deepEqual(ownDetail.data, {
    id: ownIds[0],
    title: "Tie first",
    source_filename: "owner-read-fixture.pdf",
  });
  const foreignDetail = await client.from("recipes").select("id,title").eq("id", foreignId).maybeSingle();
  assert.ifError(foreignDetail.error);
  assert.equal(foreignDetail.data, null);
});

test("finalization saves only complete candidates atomically, reads back per owner and replays safely", async () => {
  const user = await createUser(`pdf-recipes-a-${randomUUID()}@example.test`);
  const other = await createUser(`pdf-recipes-b-${randomUUID()}@example.test`);
  const svc = service(user.id);
  const document = sourceDocument(sha(), "summer.pdf");
  const { created, candidates, body } = await processAll(svc, document);
  assert.deepEqual(
    candidates.map((item) => [item.batchIndex, item.status]),
    [
      [0, "complete"],
      [1, "incomplete"],
    ],
  );
  // One active import per evaluator.
  await assert.rejects(svc.createImport(createBody(sourceDocument(sha(), "other.pdf"))), {
    code: "active-import-exists",
  });

  // Altered content, a missing candidate and a cross-account submission are rejected without writes.
  const altered = roundTrip(body);
  altered.candidates[0].candidate.ingredientGroups[0].ingredients[0].quantity = "1000";
  await assert.rejects(svc.finalize(created.importId, altered), { code: "payload-digest-mismatch" });
  await assert.rejects(svc.finalize(created.importId, { ...body, candidates: body.candidates.slice(0, 1) }), {
    code: "payload-digest-mismatch",
  });
  await assert.rejects(svc.finalize(created.importId, { ...body, manifestDigest: digest("x") }), {
    code: "manifest-mismatch",
  });
  await assert.rejects(service(other.id).finalize(created.importId, body), { code: "import-not-found" });
  assert.deepEqual(await ownRecipes(user), []);

  const first = await svc.finalize(created.importId, roundTrip(body));
  assert.equal(first.status, "committed");
  assert.deepEqual([first.saved, first.alreadySaved, first.pending], [1, 0, 1]);
  const rows = await ownRecipes(user);
  assert.deepEqual(
    rows.map((row) => row.id),
    first.savedIds,
  );
  assert.equal(rows[0].title, "Pancakes");
  assert.equal(rows[0].source_filename, "summer.pdf");
  assert.deepEqual(rows[0].source_pages, [1]);
  assert.equal(rows[0].ingredient_groups[0].ingredients[0].quantity, "100");
  assert.equal(rows[0].incomplete_at_import, false);
  assert.deepEqual(rows[0].import_missing_reason_codes, []);
  assert.deepEqual(rows[0].current_missing_reason_codes, []);
  assert.equal(rows[0].kept_from_decision_id, null);
  assert.throws(() =>
    sql(`update public.recipes set category = null,
      current_missing_reason_codes = '{missing-category}' where id = '${rows[0].id}'`),
  );
  assert.throws(() =>
    sql(`update public.recipes set instructions = '[]'::jsonb,
      current_missing_reason_codes = '{missing-instructions}' where id = '${rows[0].id}'`),
  );
  assert.deepEqual(await ownRecipes(other), []);

  // A repeated request and a cancel after commit return the committed outcome; nothing is duplicated.
  assert.deepEqual(await svc.finalize(created.importId, roundTrip(body)), first);
  assert.deepEqual(await svc.cancel(created.importId), first);
  const status = await svc.status(created.importId);
  assert.equal(status.status, "committed");
  assert.deepEqual(status.outcome.savedIds, first.savedIds);
  assert.equal("kept" in status.outcome, false);
  assert.equal("discarded" in status.outcome, false);
  assert.equal("decisions" in status.outcome, false);
  const rawEvaluation = await admin().rpc("get_pdf_validation_import", {
    p_owner_id: user.id,
    p_import_id: created.importId,
  });
  assert.ifError(rawEvaluation.error);
  assert.deepEqual(Object.keys(rawEvaluation.data[0].outcome).sort(), [
    "alreadySaved",
    "committedAt",
    "existingIds",
    "pending",
    "saved",
    "savedIds",
  ]);
  const rawLegacyFinalize = await admin().rpc("finalize_pdf_validation_import", {
    p_owner_id: user.id,
    p_import_id: created.importId,
    p_manifest_digest: created.manifestDigest,
    p_submitted: [],
    p_recipes: [],
  });
  assert.ifError(rawLegacyFinalize.error);
  assert.deepEqual(Object.keys(rawLegacyFinalize.data[0]), [
    "status",
    "saved_count",
    "existing_count",
    "pending_count",
    "saved_ids",
    "existing_ids",
  ]);
  assert.equal((await ownRecipes(user)).length, 1);
  await assert.rejects(service(other.id).status(created.importId), { code: "import-not-found" });

  // Another import's payload cannot replace this import's server-recorded validated result.
  const otherResult = service(user.id, { title: "Different pancakes" });
  const second = await processAll(otherResult, document);
  await assert.rejects(otherResult.finalize(second.created.importId, { ...second.body, candidates: body.candidates }), {
    code: "payload-digest-mismatch",
  });
  await otherResult.cancel(second.created.importId);
});

test("product decisions are owner-scoped, idempotent, and enforce saved omission invariants", async () => {
  const user = await createUser(`pdf-decisions-${randomUUID()}@example.test`);
  const other = await createUser(`pdf-decisions-other-${randomUUID()}@example.test`);
  const fixture = await productDecisionFixture(user, sha(), "missing-category.pdf", (candidate) => ({
    ...candidate,
    title: null,
    category: null,
    ingredientGroups: [],
    missingFieldReasons: [
      { code: "missing-title", fieldPath: "title" },
      { code: "missing-ingredients", fieldPath: "ingredientGroups" },
      { code: "missing-instructions", fieldPath: "instructions" },
      { code: "missing-category", fieldPath: "category" },
    ],
  }));
  assert.deepEqual(
    [
      fixture.outcome.saved_count,
      fixture.outcome.pending_count,
      fixture.outcome.kept_count,
      fixture.outcome.discarded_count,
    ],
    [1, 1, 0, 0],
  );
  assert.deepEqual(Object.keys(fixture.outcome.decisions[0]).sort(), [
    "decisionId",
    "missingReasonCodes",
    "recipeId",
    "resolvedAt",
    "sourceStart",
    "state",
  ]);
  const productStatus = await admin().rpc("get_pdf_import", {
    p_owner_id: user.id,
    p_import_id: fixture.created.importId,
    p_channel: "product",
  });
  assert.ifError(productStatus.error);
  assert.deepEqual([productStatus.data[0].outcome.kept, productStatus.data[0].outcome.discarded], [0, 0]);
  assert.deepEqual(productStatus.data[0].outcome.decisions, fixture.outcome.decisions);
  assert.throws(() =>
    sql(`update public.pdf_incomplete_recipe_decisions
      set state = 'kept', resolved_at = clock_timestamp() where id = '${fixture.decisionId}'`),
  );

  const foreign = await admin().rpc("resolve_pdf_product_decision", {
    p_owner_id: other.id,
    p_import_id: fixture.created.importId,
    p_decision_id: fixture.decisionId,
    p_action: "keep",
    p_payload_digest: fixture.decisionDigest,
    p_recipe: fixture.incomplete,
  });
  assert.equal(foreign.error?.message, "import not found");
  const tampered = await admin().rpc("resolve_pdf_product_decision", {
    p_owner_id: user.id,
    p_import_id: fixture.created.importId,
    p_decision_id: fixture.decisionId,
    p_action: "keep",
    p_payload_digest: digest("x"),
    p_recipe: fixture.incomplete,
  });
  assert.equal(tampered.error?.message, "decision payload mismatch");

  const parameters = {
    p_owner_id: user.id,
    p_import_id: fixture.created.importId,
    p_decision_id: fixture.decisionId,
    p_action: "keep",
    p_payload_digest: fixture.decisionDigest,
    p_recipe: fixture.incomplete,
  };
  const kept = await admin().rpc("resolve_pdf_product_decision", parameters);
  assert.ifError(kept.error);
  assert.deepEqual([kept.data[0].saved_count, kept.data[0].pending_count, kept.data[0].kept_count], [2, 0, 1]);
  const replay = await admin().rpc("resolve_pdf_product_decision", parameters);
  assert.ifError(replay.error);
  assert.deepEqual(replay.data, kept.data);
  const opposite = await admin().rpc("resolve_pdf_product_decision", {
    ...parameters,
    p_action: "discard",
    p_payload_digest: null,
    p_recipe: null,
  });
  assert.equal(opposite.error?.message, "decision conflict");

  const rows = await ownRecipes(user);
  const incomplete = rows.find((recipe) => recipe.source_start_page === 2);
  assert.ok(incomplete);
  assert.equal(incomplete.title, null);
  assert.equal(incomplete.category, null);
  assert.deepEqual(incomplete.ingredient_groups, []);
  assert.deepEqual(incomplete.instructions, []);
  assert.equal(incomplete.incomplete_at_import, true);
  assert.deepEqual(incomplete.import_missing_reason_codes, [
    "missing-title",
    "missing-ingredients",
    "missing-instructions",
    "missing-category",
  ]);
  assert.deepEqual(incomplete.current_missing_reason_codes, incomplete.import_missing_reason_codes);
  assert.equal(incomplete.kept_from_decision_id, fixture.decisionId);
  assert.throws(() => sql(`update public.recipes set incomplete_at_import = false where id = '${incomplete.id}'`));
  assert.throws(() =>
    sql(`update public.recipes set kept_from_decision_id = gen_random_uuid() where id = '${incomplete.id}'`),
  );
  assert.throws(() =>
    sql(`update public.recipes set import_missing_reason_codes = '{missing-category}' where id = '${incomplete.id}'`),
  );
  assert.throws(() =>
    sql(`update public.recipes set current_missing_reason_codes =
      '{missing-ingredients,missing-instructions,missing-category}' where id = '${incomplete.id}'`),
  );
  assert.throws(() =>
    sql(`update public.recipes set current_missing_reason_codes =
      '{missing-title,missing-instructions,missing-category}' where id = '${incomplete.id}'`),
  );
  assert.throws(() =>
    sql(`update public.recipes set current_missing_reason_codes =
      '{missing-title,missing-ingredients,missing-category}' where id = '${incomplete.id}'`),
  );
  assert.throws(() =>
    sql(`update public.recipes set current_missing_reason_codes =
      '{missing-title,missing-ingredients,missing-instructions}' where id = '${incomplete.id}'`),
  );
  assert.throws(() =>
    sql(`update public.recipes set current_missing_reason_codes =
      '{missing-category,missing-instructions,missing-ingredients,missing-title}'
      where id = '${incomplete.id}'`),
  );
  assert.throws(() =>
    sql(`update public.recipes set current_missing_reason_codes = '{unknown-omission}'
      where id = '${incomplete.id}'`),
  );
  // Semantic omissions may survive after structural content is repaired, but shape-dependent and
  // optional omission codes must still agree with the current stored values.
  sql(`update public.recipes set title = 'Soup', category = 'lunch',
    ingredient_groups = '[{"label":null,"ingredients":[{"name":"water","quantity":"200","unit":"ml","sourceText":"200 ml water"}]}]'::jsonb,
    instructions = '["Restored step"]'::jsonb,
    current_missing_reason_codes =
      '{missing-ingredient-content,missing-variant-content,missing-continuation}' where id = '${incomplete.id}'`);
  for (const structuralCode of ["missing-title", "missing-ingredients", "missing-instructions", "missing-category"])
    assert.throws(() =>
      sql(`update public.recipes set current_missing_reason_codes =
        '{${structuralCode}}' where id = '${incomplete.id}'`),
    );
  assert.throws(() =>
    sql(`update public.recipes set current_missing_reason_codes =
      '{missing-source-metadata}' where id = '${incomplete.id}'`),
  );
  assert.throws(() =>
    sql(`update public.recipes set servings = '2',
      current_missing_reason_codes =
        '{missing-ingredient-content,missing-variant-content,missing-continuation,absent-servings}'
      where id = '${incomplete.id}'`),
  );
  assert.throws(() =>
    sql(`update public.recipes set footnotes = '["note"]'::jsonb,
      current_missing_reason_codes =
        '{missing-ingredient-content,missing-variant-content,missing-continuation,absent-footnotes}'
      where id = '${incomplete.id}'`),
  );
  assert.throws(() => sql(`update public.recipes set source_filename = null where id = '${incomplete.id}'`));
  assert.throws(() => sql(`update public.recipes set source_pages = '{}' where id = '${incomplete.id}'`));
});

test("concurrent opposite decisions serialize to one durable outcome", async () => {
  const user = await createUser(`pdf-decision-race-${randomUUID()}@example.test`);
  const fixture = await productDecisionFixture(user);
  const base = {
    p_owner_id: user.id,
    p_import_id: fixture.created.importId,
    p_decision_id: fixture.decisionId,
  };
  const [keep, discard] = await Promise.all([
    admin().rpc("resolve_pdf_product_decision", {
      ...base,
      p_action: "keep",
      p_payload_digest: fixture.decisionDigest,
      p_recipe: fixture.incomplete,
    }),
    admin().rpc("resolve_pdf_product_decision", { ...base, p_action: "discard" }),
  ]);
  assert.equal([keep, discard].filter((result) => !result.error).length, 1);
  assert.equal([keep, discard].filter((result) => result.error?.message === "decision conflict").length, 1);

  const decisions = await admin().rpc("get_pdf_product_decisions", {
    p_owner_id: user.id,
    p_import_id: fixture.created.importId,
  });
  assert.ifError(decisions.error);
  assert.ok(["kept", "discarded"].includes(decisions.data[0].state));
  const productStatus = await admin().rpc("get_pdf_import", {
    p_owner_id: user.id,
    p_import_id: fixture.created.importId,
    p_channel: "product",
  });
  assert.ifError(productStatus.error);
  assert.equal(productStatus.data[0].outcome.pending, 0);
  assert.equal(productStatus.data[0].outcome.kept + productStatus.data[0].outcome.discarded, 1);
});

test("discard resolves without content and product finalization rejects evaluation imports", async () => {
  const user = await createUser(`pdf-discard-${randomUUID()}@example.test`);
  const fixture = await productDecisionFixture(user);
  const discarded = await admin().rpc("resolve_pdf_product_decision", {
    p_owner_id: user.id,
    p_import_id: fixture.created.importId,
    p_decision_id: fixture.decisionId,
    p_action: "discard",
  });
  assert.ifError(discarded.error);
  assert.deepEqual(
    [discarded.data[0].pending_count, discarded.data[0].kept_count, discarded.data[0].discarded_count],
    [0, 0, 1],
  );
  const replay = await admin().rpc("resolve_pdf_product_decision", {
    p_owner_id: user.id,
    p_import_id: fixture.created.importId,
    p_decision_id: fixture.decisionId,
    p_action: "discard",
  });
  assert.ifError(replay.error);
  assert.deepEqual(replay.data, discarded.data);
  assert.equal((await ownRecipes(user)).filter((recipe) => recipe.source_start_page === 2).length, 0);

  const evaluation = await processAll(service(user.id), sourceDocument(sha(), "evaluation-only.pdf"));
  const rejected = await admin().rpc("finalize_pdf_product_import", {
    p_owner_id: user.id,
    p_import_id: evaluation.created.importId,
    p_manifest_digest: evaluation.created.manifestDigest,
    p_submitted: [],
    p_recipes: [],
    p_decisions: [],
  });
  assert.equal(rejected.error?.message, "import not found");
  await service(user.id).cancel(evaluation.created.importId);
});

test("a reimport keep points D2 at existing R while R retains its D1 origin", async () => {
  const user = await createUser(`pdf-decision-reimport-${randomUUID()}@example.test`);
  const fingerprint = sha();
  const first = await productDecisionFixture(user, fingerprint, "original.pdf");
  const firstKeep = await admin().rpc("resolve_pdf_product_decision", {
    p_owner_id: user.id,
    p_import_id: first.created.importId,
    p_decision_id: first.decisionId,
    p_action: "keep",
    p_payload_digest: first.decisionDigest,
    p_recipe: first.incomplete,
  });
  assert.ifError(firstKeep.error);
  const recipeId = firstKeep.data[0].decisions[0].recipeId;
  assert.ok(recipeId);
  const editedTitle = "Owner-edited soup";
  sql(`update public.recipes set title = '${editedTitle}' where id = '${recipeId}'`);

  const second = await productDecisionFixture(user, fingerprint, "renamed.pdf");
  const secondKeep = await admin().rpc("resolve_pdf_product_decision", {
    p_owner_id: user.id,
    p_import_id: second.created.importId,
    p_decision_id: second.decisionId,
    p_action: "keep",
    p_payload_digest: second.decisionDigest,
    p_recipe: second.incomplete,
  });
  assert.ifError(secondKeep.error);
  assert.equal(secondKeep.data[0].decisions[0].recipeId, recipeId);
  assert.equal(secondKeep.data[0].existing_ids.includes(recipeId), true);

  const recipe = (await ownRecipes(user)).find((row) => row.id === recipeId);
  assert.ok(recipe);
  assert.equal(recipe.title, editedTitle);
  assert.equal(recipe.import_id, await internalImportId(user.id, first.created.importId));
  assert.equal(recipe.kept_from_decision_id, first.decisionId);
  const decisions = await admin().rpc("get_pdf_product_decisions", {
    p_owner_id: user.id,
    p_import_id: second.created.importId,
  });
  assert.ifError(decisions.error);
  assert.equal(decisions.data[0].decision_id, second.decisionId);
  assert.equal(decisions.data[0].recipe_id, recipeId);
  assert.equal(decisions.data[0].state, "kept");
});

test("tampered batch input is rejected before any reservation", async () => {
  const user = await createUser(`pdf-recipes-tamper-${randomUUID()}@example.test`);
  const calls = [];
  const svc = service(user.id, { calls });
  const document = sourceDocument(sha(), "tamper.pdf");
  const created = roundTrip(await svc.createImport(createBody(document)));
  const batch = roundTrip(batchFromManifest(document.source, document.pages, created.manifest.batches[0]));
  const changedText = roundTrip(batch);
  changedText.pages[0].items[1].text = "900 g flour";
  await assert.rejects(svc.processBatch(created.importId, changedText), { code: "page-digest-mismatch" });
  const extraPage = roundTrip(batch);
  extraPage.corePages = [1, 2];
  await assert.rejects(svc.processBatch(created.importId, extraPage), { code: "invalid-batch-context" });
  assert.deepEqual(calls, []);
  const state = await admin().rpc("get_pdf_import_state", { p_owner_id: user.id, p_import_id: created.importId });
  assert.ifError(state.error);
  assert.deepEqual(state.data[0].batches, []);
  await svc.cancel(created.importId);
});

test("a complete extraction failure writes no recipes and keeps the possible charge held", async () => {
  const user = await createUser(`pdf-recipes-fail-${randomUUID()}@example.test`);
  const svc = service(user.id, { fail: true });
  const document = sourceDocument(sha(), "fail.pdf");
  const created = roundTrip(await svc.createImport(createBody(document)));
  const batch = batchFromManifest(document.source, document.pages, created.manifest.batches[0]);
  await assert.rejects(svc.processBatch(created.importId, roundTrip(batch)));
  const outcome = await svc.finalize(created.importId, { manifestDigest: created.manifestDigest, candidates: [] });
  assert.equal(outcome.status, "failed");
  assert.deepEqual([outcome.saved, outcome.alreadySaved, outcome.pending], [0, 0, 0]);
  assert.deepEqual(await ownRecipes(user), []);
  assert.equal((await importScope(user.id, created.importId)).held_nano_usd, 1000);
});

test("a cancel that lands after the open check still prevents reservation and dispatch", async () => {
  const user = await createUser(`pdf-recipes-cancel-race-${randomUUID()}@example.test`);
  const document = sourceDocument(sha(), "cancel-race.pdf");
  let dispatched = 0;
  let importId;
  const svc = createValidationService({
    client: admin(),
    ownerId: user.id,
    apiKey: "unused-test-key",
    prepareBatches: async (source, pages) => createTextBatches(source, pages, { corePagesPerBatch: 1 }),
    // The service already checked the import is open; the user cancels before the reservation.
    recognize: async (options) => {
      await admin().rpc("cancel_pdf_validation_import", { p_owner_id: user.id, p_import_id: importId });
      return dispatchWithSpendingControl({
        state: options.state,
        reservation: { ...options.reservation, maximumCostNanoUsd: 1000, pricing },
        dispatch: async () => {
          dispatched++;
          throw new Error("must not dispatch");
        },
      });
    },
  });
  const created = roundTrip(await svc.createImport(createBody(document)));
  importId = created.importId;
  const batch = batchFromManifest(document.source, document.pages, created.manifest.batches[0]);
  await assert.rejects(svc.processBatch(importId, roundTrip(batch)), { code: "import-not-processing" });
  assert.equal(dispatched, 0);
  // No reservation was admitted: nothing is held or spent for this import, and no batch was claimed.
  const internalId = await internalImportId(user.id, importId);
  const importBudget = await admin().rpc("get_pdf_budget_scope", { p_scope_key: `import:${internalId}` });
  assert.ifError(importBudget.error);
  assert.ok(importBudget.data.every((row) => Number(row.held_nano_usd) === 0 && Number(row.spent_nano_usd) === 0));
  const state = await admin().rpc("get_pdf_import_state", { p_owner_id: user.id, p_import_id: importId });
  assert.ifError(state.error);
  assert.ok(state.data[0].batches.every((entry) => !entry.reservationId && entry.status !== "dispatch-claimed"));
  assert.equal((await svc.status(importId)).status, "cancelled");
  assert.deepEqual(await ownRecipes(user), []);
});

test("a client-chosen import id recovers a lost create response and cannot be reused", async () => {
  const user = await createUser(`pdf-recipes-create-${randomUUID()}@example.test`);
  const other = await createUser(`pdf-recipes-create-other-${randomUUID()}@example.test`);
  const svc = service(user.id);
  const document = sourceDocument(sha(), "create.pdf");
  const importId = randomUUID();
  // A cancel sent before the create lands finds nothing and writes nothing.
  await assert.rejects(svc.cancel(importId), { code: "import-not-found" });
  const first = roundTrip(await svc.createImport(createBody(document, importId)));
  assert.equal(first.importId, importId);
  // The create response is "lost": retrying with the same id returns the same import, not a 409.
  const retried = roundTrip(await svc.createImport(createBody(document, importId)));
  assert.deepEqual([retried.importId, retried.manifestDigest], [importId, first.manifestDigest]);
  // The same owner cannot reuse the id for different content.
  await assert.rejects(svc.createImport(createBody(sourceDocument(sha(), "create.pdf"), importId)), {
    code: "import-id-conflict",
  });
  // Another owner receives an independent import in their own public-id namespace.
  const otherSvc = service(other.id);
  const otherCreated = roundTrip(await otherSvc.createImport(createBody(sourceDocument(sha(), "x.pdf"), importId)));
  assert.equal(otherCreated.importId, importId);
  assert.notEqual(await internalImportId(user.id, importId), await internalImportId(other.id, importId));
  assert.throws(() =>
    sql(`update public.pdf_imports set client_import_id = gen_random_uuid()
      where owner_id = '${user.id}' and client_import_id = '${importId}'`),
  );
  assert.equal((await svc.status(importId)).status, "processing");
  assert.equal((await otherSvc.status(importId)).status, "processing");
  await assert.rejects(svc.createImport({ ...createBody(document), importId: "not-a-uuid" }), {
    code: "invalid-request",
  });
  // The browser can always close the import by the id it chose, which frees the evaluator slot.
  assert.equal((await svc.cancel(importId)).status, "cancelled");
  assert.equal((await otherSvc.cancel(importId)).status, "cancelled");
  const next = roundTrip(await svc.createImport(createBody(sourceDocument(sha(), "next.pdf"))));
  await svc.cancel(next.importId);
});

test("import channel is immutable, route-scoped, and product reservations do not consume F-01", async () => {
  const user = await createUser(`pdf-channel-${randomUUID()}@example.test`);
  const evaluation = service(user.id);
  const evaluationCreated = roundTrip(
    await evaluation.createImport(createBody(sourceDocument(sha(), "evaluation.pdf"))),
  );
  const evaluationRead = await admin().rpc("get_pdf_import", {
    p_owner_id: user.id,
    p_import_id: evaluationCreated.importId,
    p_channel: "evaluation",
  });
  assert.ifError(evaluationRead.error);
  assert.equal(evaluationRead.data[0].channel, "evaluation");
  const productCrossRead = await admin().rpc("get_pdf_import", {
    p_owner_id: user.id,
    p_import_id: evaluationCreated.importId,
    p_channel: "product",
  });
  assert.ifError(productCrossRead.error);
  assert.deepEqual(productCrossRead.data, []);
  await assert.rejects(service(user.id, {}, "product").status(evaluationCreated.importId), {
    code: "import-not-found",
  });
  assert.throws(() =>
    sql(`update public.pdf_imports set channel = 'product'
      where owner_id = '${user.id}' and client_import_id = '${evaluationCreated.importId}'`),
  );
  const afterRejectedUpdate = await admin().rpc("get_pdf_import", {
    p_owner_id: user.id,
    p_import_id: evaluationCreated.importId,
    p_channel: "evaluation",
  });
  assert.ifError(afterRejectedUpdate.error);
  assert.equal(afterRejectedUpdate.data[0].channel, "evaluation");
  await evaluation.cancel(evaluationCreated.importId);

  const product = service(user.id, {}, "product");
  const beforeF01 = await scope("f01");
  const document = sourceDocument(sha(), "product.pdf");
  const created = roundTrip(await product.createImport(createBody(document)));
  const firstBatch = batchFromManifest(document.source, document.pages, created.manifest.batches[0]);
  await product.processBatch(created.importId, roundTrip(firstBatch));
  assert.deepEqual(await scope("f01"), beforeF01);
  assert.equal((await importScope(user.id, created.importId)).spent_nano_usd, 2);
  const month = await scope(`month:${new Date().toISOString().slice(0, 7)}`);
  assert.ok(month.spent_nano_usd >= 2);
  await product.cancel(created.importId);
});

test("an import that expired before finalize saves nothing, even with valid content", async () => {
  const user = await createUser(`pdf-recipes-expired-${randomUUID()}@example.test`);
  const svc = service(user.id);
  const { created, body } = await processAll(svc, sourceDocument(sha(), "expired.pdf"));
  sql(
    `update public.pdf_imports set expires_at = clock_timestamp() - interval '1 second'
      where owner_id = '${user.id}' and client_import_id = '${created.importId}'`,
  );
  const outcome = await svc.finalize(created.importId, body);
  assert.equal(outcome.status, "failed");
  assert.deepEqual([outcome.saved, outcome.alreadySaved], [0, 0]);
  assert.deepEqual(await ownRecipes(user), []);
  assert.equal((await svc.status(created.importId)).status, "failed");
});

test("concurrent finalize and cancel serialize on the import row", async () => {
  for (let attempt = 0; attempt < 3; attempt++) {
    const user = await createUser(`pdf-recipes-race-${randomUUID()}@example.test`);
    const svc = service(user.id);
    const { created, body } = await processAll(svc, sourceDocument(sha(), "race.pdf"));
    const [finalized, cancelled] = await Promise.allSettled([
      svc.finalize(created.importId, body),
      svc.cancel(created.importId),
    ]);
    assert.equal(finalized.status, "fulfilled");
    assert.equal(cancelled.status, "fulfilled");
    const status = await svc.status(created.importId);
    const rows = await ownRecipes(user);
    if (status.status === "committed") {
      assert.equal(rows.length, 1);
      assert.deepEqual(
        cancelled.value.savedIds,
        rows.map((row) => row.id),
      );
      assert.equal(finalized.value.status, "committed");
    } else {
      assert.equal(status.status, "cancelled");
      assert.equal(finalized.value.status, "cancelled");
      assert.deepEqual(rows, []);
    }
  }
});

test("concurrent product finalizers return one canonical recipe and decision outcome", async () => {
  const user = await createUser(`pdf-product-finalize-race-${randomUUID()}@example.test`);
  const svc = service(user.id, {}, "product");
  const { created, body } = await processAll(svc, sourceDocument(sha(), "product-finalize-race.pdf"));

  const responses = await Promise.all([
    svc.finalize(created.importId, roundTrip(body)),
    svc.finalize(created.importId, roundTrip(body)),
  ]);

  await assertProductRaceState(user, svc, created.importId, responses);
});

test("product finalize and cancel return the committed outcome when finalize wins", async () => {
  const user = await createUser(`pdf-product-finalize-wins-${randomUUID()}@example.test`);
  const setup = service(user.id, {}, "product");
  const { created, body } = await processAll(setup, sourceDocument(sha(), "product-finalize-wins.pdf"));
  const finalized = deferred();
  const finalizeSvc = service(
    user.id,
    {
      client: orderedRpcClient("finalize_pdf_product_import", null, finalized.resolve),
    },
    "product",
  );
  const cancelSvc = service(
    user.id,
    {
      client: orderedRpcClient("cancel_pdf_validation_import", finalized.promise),
    },
    "product",
  );

  const responses = await Promise.all([
    finalizeSvc.finalize(created.importId, roundTrip(body)),
    cancelSvc.cancel(created.importId),
  ]);

  assert.equal(responses[0].status, "committed");
  await assertProductRaceState(user, setup, created.importId, responses);
});

test("product finalize and cancel return the empty cancelled outcome when cancel wins", async () => {
  const user = await createUser(`pdf-product-cancel-wins-${randomUUID()}@example.test`);
  const setup = service(user.id, {}, "product");
  const { created, body } = await processAll(setup, sourceDocument(sha(), "product-cancel-wins.pdf"));
  const cancelled = deferred();
  const cancelSvc = service(
    user.id,
    {
      client: orderedRpcClient("cancel_pdf_validation_import", null, cancelled.resolve),
    },
    "product",
  );
  const finalizeSvc = service(
    user.id,
    {
      client: orderedRpcClient("finalize_pdf_product_import", cancelled.promise),
    },
    "product",
  );

  const responses = await Promise.all([
    finalizeSvc.finalize(created.importId, roundTrip(body)),
    cancelSvc.cancel(created.importId),
  ]);

  assert.equal(responses[0].status, "cancelled");
  await assertProductRaceState(user, setup, created.importId, responses);
});

test("a lost commit response is recovered by status without another model call", async () => {
  const user = await createUser(`pdf-recipes-lost-${randomUUID()}@example.test`);
  const calls = [];
  const svc = service(user.id, { calls });
  const { created, body } = await processAll(svc, sourceDocument(sha(), "lost.pdf"));
  const callsBefore = calls.length;
  await svc.finalize(created.importId, body); // Response "lost" by the client.
  const recovered = await svc.status(created.importId);
  assert.equal(recovered.status, "committed");
  assert.equal(recovered.outcome.saved, 1);
  assert.deepEqual(
    (await ownRecipes(user)).map((row) => row.id),
    recovered.outcome.savedIds,
  );
  assert.equal(calls.length, callsBefore);
});

test("identical bytes under a renamed file skip saved recipes and keep edits; other owners stay independent", async () => {
  const user = await createUser(`pdf-recipes-dedup-${randomUUID()}@example.test`);
  const other = await createUser(`pdf-recipes-dedup-other-${randomUUID()}@example.test`);
  const fingerprint = sha();
  const svc = service(user.id);
  const first = await processAll(svc, sourceDocument(fingerprint, "original.pdf"));
  const committed = await svc.finalize(first.created.importId, first.body);
  assert.equal(committed.saved, 1);
  const [saved] = committed.savedIds;
  const [beforeEdit] = await ownRecipes(user);
  const edited = await admin().rpc("update_owned_recipe", {
    p_owner_id: user.id,
    p_recipe_id: saved,
    p_expected_updated_at: beforeEdit.updated_at,
    p_title: "Edited pancakes",
    p_ingredient_groups: beforeEdit.ingredient_groups,
    p_instructions: beforeEdit.instructions,
    p_current_missing_reason_codes: beforeEdit.current_missing_reason_codes,
  });
  assert.ifError(edited.error);

  const renamed = await processAll(svc, sourceDocument(fingerprint, "renamed copy.pdf"));
  const again = await svc.finalize(renamed.created.importId, renamed.body);
  assert.deepEqual([again.saved, again.alreadySaved, again.pending], [0, 1, 1]);
  assert.deepEqual(again.existingIds, [saved]);
  const rows = await ownRecipes(user);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "Edited pancakes");
  assert.equal(rows[0].source_filename, "original.pdf");

  // A later failed attempt on the same file never deletes earlier rows.
  const failing = service(user.id, { fail: true });
  const document = sourceDocument(fingerprint, "original.pdf");
  const failed = roundTrip(await failing.createImport(createBody(document)));
  await assert.rejects(
    failing.processBatch(
      failed.importId,
      roundTrip(batchFromManifest(document.source, document.pages, failed.manifest.batches[0])),
    ),
  );
  assert.equal((await ownRecipes(user)).length, 1);

  const independent = service(other.id);
  const otherImport = await processAll(independent, sourceDocument(fingerprint, "original.pdf"));
  const otherOutcome = await independent.finalize(otherImport.created.importId, otherImport.body);
  assert.deepEqual([otherOutcome.saved, otherOutcome.alreadySaved], [1, 0]);
  assert.notDeepEqual(otherOutcome.savedIds, [saved]);
  assert.equal((await ownRecipes(other))[0].title, "Pancakes");
  assert.equal((await ownRecipes(user))[0].title, "Edited pancakes");
});

test("benchmark recipe read-back is service-role only and scoped to owner and import", async () => {
  const user = await createUser(`pdf-benchmark-read-${randomUUID()}@example.test`);
  const other = await createUser(`pdf-benchmark-read-other-${randomUUID()}@example.test`);
  const svc = service(user.id);
  const { created, body } = await processAll(svc, sourceDocument(sha(), "benchmark.pdf"));
  const outcome = await svc.finalize(created.importId, body);
  const parameters = { p_owner_id: user.id, p_import_id: created.importId };
  const own = await admin().rpc("get_pdf_import_recipes", parameters);
  assert.ifError(own.error);
  assert.deepEqual(
    own.data.map((row) => row.id),
    outcome.savedIds,
  );
  assert.deepEqual(Object.keys(own.data[0]), [
    "id",
    "source_start_page",
    "source_start_item",
    "source_pages",
    "title",
    "category",
    "source_category",
    "ingredient_groups",
    "instructions",
    "servings",
    "footnotes",
  ]);
  assert.equal(own.data[0].ingredient_groups[0].ingredients[0].quantity, "100");
  const foreign = await admin().rpc("get_pdf_import_recipes", { ...parameters, p_owner_id: other.id });
  assert.ifError(foreign.error);
  assert.deepEqual(foreign.data, []);
  for (const caller of [publicClient(), await signedIn(user)])
    assert.ok((await caller.rpc("get_pdf_import_recipes", parameters)).error);
});

test("recipe search matches tomato forms without substitutions and stays owner scoped", async () => {
  const user = await createUser(`recipe-search-${randomUUID()}@example.test`);
  const foreignUser = await createUser(`recipe-search-foreign-${randomUUID()}@example.test`);
  const fixtures = [
    { owner: user, title: "Tomato salad", ingredient: "Pomidory czerwone" },
    { owner: user, title: "Passata soup", ingredient: "passata" },
    { owner: user, title: "Ketchup sauce", ingredient: "ketchup" },
    { owner: foreignUser, title: "Foreign tomato", ingredient: "pomidor" },
  ];

  for (const [index, fixture] of fixtures.entries()) {
    const recipeId = randomUUID();
    const importId = randomUUID();
    seedSearchRecipe({
      id: recipeId,
      importId,
      ownerId: fixture.owner.id,
      fingerprint: sha(),
      title: fixture.title,
      createdAt: `2026-11-24T00:00:0${index}Z`,
      ingredientNames: [fixture.ingredient],
    });
  }

  const client = await signedIn(user);
  const result = await client.rpc("search_recipes", { p_category: null, p_ingredient: "pomidor" });
  assert.ifError(result.error);
  assert.deepEqual(
    result.data.map((recipe) => recipe.title),
    ["Tomato salad"],
  );
  for (const unsupported of ["!!!", "🥑", "é"]) {
    const emptyTokens = await client.rpc("search_recipes", { p_category: null, p_ingredient: unsupported });
    assert.ifError(emptyTokens.error);
    assert.deepEqual(emptyTokens.data, []);
  }
  assert.ok((await publicClient().rpc("search_recipes", { p_category: null, p_ingredient: "pomidor" })).error);
  assert.ok((await admin().rpc("search_recipes", { p_category: null, p_ingredient: "pomidor" })).error);
});

test("recipe search matches common Polish ingredient inflections in both directions", async () => {
  const user = await createUser(`recipe-search-inflections-${randomUUID()}@example.test`);
  const id = randomUUID();
  seedSearchRecipe({
    id,
    importId: randomUUID(),
    ownerId: user.id,
    fingerprint: sha(),
    title: "Vegetable soup",
    createdAt: "2026-11-24T00:00:00Z",
    ingredientNames: ["czerwonej cebuli", "czosnek", "marchewki", "ziemniaków", "papryką", "jajka"],
  });

  const client = await signedIn(user);
  for (const ingredient of ["cebula", "cebule", "czosnku", "marchewka", "ziemniak", "papryka", "jajko"]) {
    const result = await client.rpc("search_recipes", { p_ingredient: ingredient });
    assert.ifError(result.error);
    assert.deepEqual(
      result.data.map((recipe) => recipe.id),
      [id],
      ingredient,
    );
  }
  for (const ingredient of ["cebulka", "szalotka", "paprykarz", "cebula czosnek"]) {
    const result = await client.rpc("search_recipes", { p_ingredient: ingredient });
    assert.ifError(result.error);
    assert.deepEqual(result.data, [], ingredient);
  }
});

test("the tomato rule normalizes only the approved noun and adjective endings", async () => {
  const user = await createUser(`recipe-search-tomato-family-${randomUUID()}@example.test`);
  const id = randomUUID();
  const approved = [
    "pomidor",
    "pomidora",
    "pomidorowi",
    "pomidorem",
    "pomidorze",
    "pomidory",
    "pomidorów",
    "pomidorom",
    "pomidorami",
    "pomidorach",
    "pomidorowy",
    "pomidorowa",
    "pomidorowe",
    "pomidorowego",
    "pomidorowej",
    "pomidorowemu",
    "pomidorowym",
    "pomidorową",
    "pomidorowych",
    "pomidorowymi",
  ];
  seedSearchRecipe({
    id,
    importId: randomUUID(),
    ownerId: user.id,
    fingerprint: sha(),
    title: "Tomato family",
    createdAt: "2026-11-24T00:30:00Z",
    ingredientNames: [...approved, "pomidorowo", "pomidorek"],
  });

  const stored = await (await signedIn(user)).from("recipes").select("ingredient_search_groups").eq("id", id).single();
  assert.ifError(stored.error);
  assert.deepEqual(stored.data.ingredient_search_groups, [
    ...approved.map(() => ["pomidor"]),
    ["pomidorowo"],
    ["pomidorek"],
  ]);
});

test("recipe search keeps multiword tokens in one ingredient and combines filters with AND", async () => {
  const user = await createUser(`recipe-search-tokens-${randomUUID()}@example.test`);
  const fixtures = [
    { title: "Rice bowl", category: "lunch", ingredients: ["Ryż basmati"] },
    { title: "Split tokens", category: "lunch", ingredients: ["ryż", "basmati"] },
    { title: "Inflected rice", category: "lunch", ingredients: ["ryżu basmati"] },
    { title: "Dinner rice", category: "dinner", ingredients: ["ryż basmati"] },
  ];
  const ids = new Map();

  for (const [index, fixture] of fixtures.entries()) {
    const id = randomUUID();
    ids.set(fixture.title, id);
    seedSearchRecipe({
      id,
      importId: randomUUID(),
      ownerId: user.id,
      fingerprint: sha(),
      title: fixture.title,
      createdAt: `2026-11-24T01:00:0${index}Z`,
      category: fixture.category,
      ingredientNames: fixture.ingredients,
    });
  }

  const client = await signedIn(user);
  const combined = await client.rpc("search_recipes", { p_category: "lunch", p_ingredient: "BASMATI ryż" });
  assert.ifError(combined.error);
  assert.deepEqual(
    combined.data.map((recipe) => recipe.title),
    ["Rice bowl"],
  );

  const exact = await client.rpc("search_recipes", { p_category: null, p_ingredient: "ryż" });
  assert.ifError(exact.error);
  assert.deepEqual(
    exact.data.map((recipe) => recipe.title),
    ["Dinner rice", "Split tokens", "Rice bowl"],
  );

  sql(`update public.recipes
    set ingredient_groups = '[{"label":null,"ingredients":[{"name":"sos pomidorowy","quantity":null,"unit":null,"sourceText":"sos pomidorowy"}]}]'::jsonb
    where id = '${ids.get("Inflected rice")}'`);
  const updated = await client.rpc("search_recipes", { p_category: "lunch", p_ingredient: "pomidor" });
  assert.ifError(updated.error);
  assert.deepEqual(
    updated.data.map((recipe) => recipe.title),
    ["Inflected rice"],
  );
});

test("only the owner can remove a kept recipe from detail, collection and search", async () => {
  const user = await createUser(`recipe-delete-owner-${randomUUID()}@example.test`);
  const other = await createUser(`recipe-delete-other-${randomUUID()}@example.test`);
  const fixture = await productDecisionFixture(user, sha(), "delete-kept.pdf");
  const kept = await admin().rpc("resolve_pdf_product_decision", {
    p_owner_id: user.id,
    p_import_id: fixture.created.importId,
    p_decision_id: fixture.decisionId,
    p_action: "keep",
    p_payload_digest: fixture.decisionDigest,
    p_recipe: fixture.incomplete,
  });
  assert.ifError(kept.error);
  const recipeId = kept.data[0].decisions[0].recipeId;
  assert.ok(recipeId);

  const client = await signedIn(user);
  const deletion = (ownerId) => ({ p_owner_id: ownerId, p_recipe_id: recipeId });
  const find = () => client.from("recipes").select("id").eq("id", recipeId).maybeSingle();
  const search = () => client.rpc("search_recipes", { p_category: null, p_ingredient: "water" });
  const before = await search();
  assert.ifError(before.error);
  assert.deepEqual(
    before.data.map(({ id }) => id),
    [recipeId],
  );

  assert.ok((await client.rpc("delete_owned_recipe", deletion(user.id))).error);
  const foreign = await admin().rpc("delete_owned_recipe", deletion(other.id));
  assert.ifError(foreign.error);
  assert.equal(foreign.data, false);
  const unaffected = await find();
  assert.ifError(unaffected.error);
  assert.equal(unaffected.data.id, recipeId);
  const collection = (await ownRecipes(user)).map(({ id }) => id);
  assert.ok(collection.includes(recipeId));

  for (const expected of [true, false]) {
    const removed = await admin().rpc("delete_owned_recipe", deletion(user.id));
    assert.ifError(removed.error);
    assert.equal(removed.data, expected);
  }
  const detail = await find();
  assert.ifError(detail.error);
  assert.equal(detail.data, null);
  assert.deepEqual(
    (await ownRecipes(user)).map(({ id }) => id),
    collection.filter((id) => id !== recipeId),
  );
  const filtered = await search();
  assert.ifError(filtered.error);
  assert.deepEqual(filtered.data, []);
  const history = await admin().rpc("get_pdf_product_decisions", {
    p_owner_id: user.id,
    p_import_id: fixture.created.importId,
  });
  assert.ifError(history.error);
  assert.equal(history.data[0].recipe_id, recipeId);
  assert.equal(history.data[0].state, "kept");
});

test("ingredient-only search includes a kept recipe whose category is missing", async () => {
  const user = await createUser(`recipe-search-null-category-${randomUUID()}@example.test`);
  const fixture = await productDecisionFixture(user, sha(), "null-category.pdf", (candidate) => ({
    ...candidate,
    category: null,
    missingFieldReasons: [...candidate.missingFieldReasons, { code: "missing-category", fieldPath: "category" }],
  }));
  const kept = await admin().rpc("resolve_pdf_product_decision", {
    p_owner_id: user.id,
    p_import_id: fixture.created.importId,
    p_decision_id: fixture.decisionId,
    p_action: "keep",
    p_payload_digest: fixture.decisionDigest,
    p_recipe: fixture.incomplete,
  });
  assert.ifError(kept.error);

  const client = await signedIn(user);
  const ingredientOnly = await client.rpc("search_recipes", { p_category: null, p_ingredient: "water" });
  assert.ifError(ingredientOnly.error);
  assert.deepEqual(
    ingredientOnly.data.map((recipe) => recipe.title),
    ["Soup"],
  );
  const categoryAndIngredient = await client.rpc("search_recipes", {
    p_category: "lunch",
    p_ingredient: "water",
  });
  assert.ifError(categoryAndIngredient.error);
  assert.deepEqual(categoryAndIngredient.data, []);
});

test("recipe search validates direct RPC inputs before tokenization", async () => {
  const user = await createUser(`recipe-search-validation-${randomUUID()}@example.test`);
  const client = await signedIn(user);

  for (const parameters of [
    { p_category: "supper", p_ingredient: null },
    { p_category: null, p_ingredient: "a".repeat(501) },
  ]) {
    const invalid = await client.rpc("search_recipes", parameters);
    assert.equal(invalid.error?.code, "22023");
    assert.equal(invalid.data, null);
  }

  const boundary = await client.rpc("search_recipes", { p_category: null, p_ingredient: "a".repeat(500) });
  assert.ifError(boundary.error);
  assert.deepEqual(boundary.data, []);
});

test("authenticated recipe search stays below one second for 1,000 owner recipes", async () => {
  const user = await createUser(`recipe-search-performance-${randomUUID()}@example.test`);
  const importId = randomUUID();
  const fingerprint = sha();
  sql(`
    insert into public.pdf_imports (
      id, client_import_id, owner_id, channel, file_fingerprint, manifest_digest, status, expires_at, source_filename
    ) values (
      '${importId}', '${importId}', '${user.id}', 'product', '${fingerprint}', '${digest("m")}', 'committed',
      '2099-01-01T00:00:00Z', 'recipe-filter-performance.pdf'
    )
  `);
  sql(`
    insert into public.recipes (
      id, owner_id, file_fingerprint, source_start_page, source_start_item, import_id, source_filename,
      source_pages, title, category, ingredient_groups, instructions, created_at, updated_at
    )
    select
      gen_random_uuid(),
      '${user.id}',
      '${fingerprint}',
      1 + ((fixture.number - 1) / 10),
      (fixture.number - 1) % 10,
      '${importId}',
      'recipe-filter-performance.pdf',
      array[1 + ((fixture.number - 1) / 10)],
      'Performance recipe ' || fixture.number,
      case when fixture.number % 2 = 0 then 'lunch' else 'dinner' end,
      jsonb_build_array(jsonb_build_object(
        'label', null,
        'ingredients', jsonb_build_array(jsonb_build_object(
          'name', case when fixture.number % 4 = 0 then 'Pomidory czerwone' else 'ryż basmati' end,
          'quantity', null,
          'unit', null,
          'sourceText', case when fixture.number % 4 = 0 then 'Pomidory czerwone' else 'ryż basmati' end
        ))
      )),
      '["Mix and serve."]'::jsonb,
      '2026-11-24T00:00:00Z'::timestamptz + fixture.number * interval '1 second',
      '2026-11-24T00:00:00Z'::timestamptz + fixture.number * interval '1 second'
    from generate_series(1, 1000) as fixture(number);
  `);

  const samplesMs = await probeRecipeFilterPerformance({
    client: await signedIn(user),
    filters: { p_category: "lunch", p_ingredient: "pomidor" },
    expectedCount: 250,
  });
  assert.equal(samplesMs.length, 5);
  assert.ok(
    samplesMs.every((durationMs) => durationMs < 1_000),
    samplesMs.join(", "),
  );
  console.log(`Recipe filter performance (ms): ${samplesMs.map((durationMs) => durationMs.toFixed(1)).join(", ")}`);
});

test("the f01 carry-over is service-role only, additive, once-only and leaves other scopes untouched", async () => {
  const carry = {
    p_spent_nano_usd: 4_228_657_500,
    p_held_nano_usd: 147_456_000,
    p_source_limit_nano_usd: 7_000_000_000,
    p_evidence_digest: digest("e"),
  };
  for (const caller of [publicClient(), await signedIn(owner)]) {
    assert.ok((await caller.rpc("carry_over_pdf_f01_budget", carry)).error);
    assert.ok((await caller.rpc("get_pdf_budget_carryover", { p_scope_key: "f01" })).error);
  }
  for (const invalid of [
    { ...carry, p_spent_nano_usd: -1 },
    { ...carry, p_spent_nano_usd: 0, p_held_nano_usd: 0 },
    { ...carry, p_evidence_digest: "not-a-digest" },
    { ...carry, p_spent_nano_usd: 7_000_000_001, p_held_nano_usd: 0 },
  ]) {
    const rejected = await admin().rpc("carry_over_pdf_f01_budget", invalid);
    assert.equal(rejected.error?.message, "invalid carry-over");
  }
  const none = await admin().rpc("get_pdf_budget_carryover", { p_scope_key: "f01" });
  assert.ifError(none.error);
  assert.deepEqual(none.data, []);

  const month = await reserve(
    admin(),
    request(owner.id, { p_maximum_cost_nano_usd: 10, p_accounting_time: "2036-01-01T00:00:00Z" }),
  );
  assert.ifError(month.error);
  const otherScopes = [await scope("month:2036-01"), await importScope(owner.id, month.data[0].import_id)];
  const before = await scope("f01");

  const applied = await admin().rpc("carry_over_pdf_f01_budget", carry);
  assert.ifError(applied.error);
  assert.equal(applied.data[0].applied, true);
  const after = await scope("f01");
  assert.equal(after.limit_nano_usd, 7_000_000_000);
  assert.equal(after.spent_nano_usd, before.spent_nano_usd + carry.p_spent_nano_usd);
  assert.equal(after.held_nano_usd, before.held_nano_usd + carry.p_held_nano_usd);
  assert.equal(
    after.limit_nano_usd - after.spent_nano_usd - after.held_nano_usd,
    before.limit_nano_usd -
      before.spent_nano_usd -
      before.held_nano_usd -
      carry.p_spent_nano_usd -
      carry.p_held_nano_usd,
  );
  assert.deepEqual([await scope("month:2036-01"), await importScope(owner.id, month.data[0].import_id)], otherScopes);

  // The identical replay is a no-op; any different second carry-over is refused.
  const replay = await admin().rpc("carry_over_pdf_f01_budget", carry);
  assert.ifError(replay.error);
  assert.equal(replay.data[0].applied, false);
  for (const second of [
    { ...carry, p_spent_nano_usd: 1 },
    { ...carry, p_evidence_digest: digest("d") },
  ])
    assert.equal((await admin().rpc("carry_over_pdf_f01_budget", second)).error?.message, "carry-over already applied");
  assert.deepEqual(await scope("f01"), after);

  const recorded = await admin().rpc("get_pdf_budget_carryover", { p_scope_key: "f01" });
  assert.ifError(recorded.error);
  assert.equal(Number(recorded.data[0].carried_spent_nano_usd), carry.p_spent_nano_usd);
  assert.equal(Number(recorded.data[0].carried_held_nano_usd), carry.p_held_nano_usd);
  assert.equal(Number(recorded.data[0].spent_before_nano_usd), before.spent_nano_usd);
  assert.equal(Number(recorded.data[0].held_before_nano_usd), before.held_nano_usd);
  assert.equal(recorded.data[0].evidence_digest, carry.p_evidence_digest);
  // Direct table access stays closed for every API role.
  assert.ok((await admin().from("pdf_budget_carryovers").select("*")).error);
});

test("the cumulative F-01 cap remains atomic across imports and months", async () => {
  const current = await scope("f01");
  let remaining = current.limit_nano_usd - current.spent_nano_usd - current.held_nano_usd;
  while (remaining > 2) {
    const amount = Math.min(500_000_000, remaining - 1);
    const admitted = await reserve(
      admin(),
      request(owner.id, {
        p_maximum_cost_nano_usd: amount,
        p_accounting_time: remaining % 2 === 0 ? "2027-04-01T00:00:00Z" : "2028-05-01T00:00:00Z",
      }),
    );
    assert.ifError(admitted.error);
    remaining -= amount;
  }
  assert.equal(remaining, 1);

  const [left, right] = await Promise.all([
    reserve(admin(), request(owner.id, { p_accounting_time: "2029-06-01T00:00:00Z" })),
    reserve(admin(), request(owner.id, { p_accounting_time: "2030-07-01T00:00:00Z" })),
  ]);
  assert.equal([left, right].filter((result) => !result.error).length, 1);
  assert.equal([left, right].filter((result) => result.error).length, 1);
  const full = await scope("f01");
  assert.equal(full.spent_nano_usd + full.held_nano_usd, 7_000_000_000);
});
