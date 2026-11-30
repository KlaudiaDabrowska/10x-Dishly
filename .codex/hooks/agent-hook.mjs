#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const LINTED_EXTENSIONS = new Set([".astro", ".cjs", ".js", ".jsx", ".mjs", ".ts", ".tsx"]);
const TEST_FILE = /\.test\.mjs$/u;
const INTEGRATION_TESTS = new Set(["pdf-processing-db.test.mjs"]);
const MAX_FEEDBACK = 9_000;

function readPayload() {
  try {
    const raw = readFileSync(0, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function run(command, args, cwd, timeout = 120_000) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      FORCE_COLOR: "0",
      NO_COLOR: "1",
      WRANGLER_WRITE_LOGS: "false",
    },
    maxBuffer: 12 * 1024 * 1024,
    timeout,
  });
  return {
    error: result.error,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim(),
    status: result.status,
  };
}

function runTool(command, args, cwd, timeout) {
  if (process.platform === "win32") return run(command, args, cwd, timeout);
  return run("/bin/sh", ["-c", 'exec "$@"', "codex-hook", command, ...args], cwd, timeout);
}

function repoRoot(cwd) {
  const result = run("git", ["rev-parse", "--show-toplevel"], cwd, 10_000);
  return result.status === 0 && result.output ? path.resolve(result.output.split("\n")[0]) : null;
}

function inside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function localTool(root, name, args, timeout) {
  const override = process.env.CODEX_HOOK_TEST_BIN_DIR;
  if (override) {
    const executable = path.join(path.resolve(override), process.platform === "win32" ? `${name}.cmd` : name);
    if (!existsSync(executable)) return { missing: `Required hook tool is missing: ${executable}`, result: null };
    return { missing: null, result: runTool(executable, args, root, timeout) };
  }
  const npx = process.platform === "win32" ? "npx.cmd" : "npx";
  return { missing: null, result: runTool(npx, ["--no-install", name, ...args], root, timeout) };
}

function lintFiles(root, files) {
  if (files.length === 0) return null;
  const tool = localTool(root, "eslint", ["--quiet", ...files], 60_000);
  if (tool.missing) return tool.missing;
  const result = tool.result;
  if (result.error) return `ESLint could not run: ${result.error.message}`;
  if (result.status !== 0) return `ESLint failed for changed files:\n${result.output || `exit ${result.status}`}`;
  return null;
}

function patchFiles(payload, root, cwd) {
  const command = payload?.tool_input?.command;
  if (typeof command !== "string") return [];
  const found = [];
  const header = /^\*\*\* (?:Update File|Add File|Move to): (.+)$/gmu;
  for (const match of command.matchAll(header)) {
    const absolute = path.resolve(cwd, match[1].trim());
    if (inside(root, absolute) && existsSync(absolute) && LINTED_EXTENSIONS.has(path.extname(absolute))) {
      found.push(path.relative(root, absolute));
    }
  }
  return [...new Set(found)];
}

function changedFiles(root) {
  const tracked = run("git", ["diff", "--name-only", "HEAD"], root, 10_000);
  const untracked = run("git", ["ls-files", "-o", "--exclude-standard"], root, 10_000);
  if (tracked.status !== 0 || untracked.status !== 0)
    return { error: "Git could not enumerate changed files.", files: [] };
  const files = `${tracked.output}\n${untracked.output}`
    .split("\n")
    .map((item) => item.trim())
    .filter(Boolean)
    .filter((item) => inside(root, path.resolve(root, item)) && existsSync(path.resolve(root, item)));
  return { error: null, files: [...new Set(files)].sort() };
}

function importedFiles(testFile) {
  const source = readFileSync(testFile, "utf8");
  const imports = [];
  const pattern = /(?:from\s*|import\s*\()\s*["']([^"']+)["']/gu;
  for (const match of source.matchAll(pattern)) {
    if (!match[1].startsWith(".")) continue;
    imports.push(path.resolve(path.dirname(testFile), match[1]));
  }
  return imports;
}

function relatedTests(root, changed) {
  const scripts = path.join(root, "scripts");
  if (!existsSync(scripts)) return [];
  const changedAbsolute = new Set(changed.map((item) => path.resolve(root, item)));
  const tests = readdirSync(scripts)
    .filter((name) => TEST_FILE.test(name) && !INTEGRATION_TESTS.has(name))
    .map((name) => path.join(scripts, name));
  return tests.filter(
    (testFile) => changedAbsolute.has(testFile) || importedFiles(testFile).some((item) => changedAbsolute.has(item)),
  );
}

function runRelatedTests(root, tests) {
  const failures = [];
  for (const testFile of tests) {
    const result = runTool(process.platform === "win32" ? "node.exe" : "node", [testFile], root, 60_000);
    if (result.error || result.status !== 0) {
      failures.push(
        `${path.relative(root, testFile)}:\n${result.output || result.error?.message || `exit ${result.status}`}`,
      );
    }
  }
  return failures.length ? `Related tests failed:\n${failures.join("\n\n")}` : null;
}

function typecheck(root) {
  const tool = localTool(root, "astro", ["check"], 110_000);
  if (tool.missing) return tool.missing;
  const result = tool.result;
  if (result.error) return `Astro check could not run: ${result.error.message}`;
  if (result.status !== 0) return `Astro check failed:\n${result.output || `exit ${result.status}`}`;
  return null;
}

function fail(parts) {
  const message = `Codex quality hook: fix these before finishing.\n\n${parts.filter(Boolean).join("\n\n")}`;
  process.stderr.write(`${message.slice(0, MAX_FEEDBACK)}\n`);
  process.exit(2);
}

function succeedStop() {
  process.stdout.write("{}\n");
}

function postTool(payload) {
  const cwd = typeof payload.cwd === "string" ? path.resolve(payload.cwd) : process.cwd();
  const root = repoRoot(cwd);
  if (!root) return;
  const failure = lintFiles(root, patchFiles(payload, root, cwd));
  if (failure) fail([failure]);
}

function stop(payload) {
  if (payload.stop_hook_active === true) return succeedStop();
  const cwd = typeof payload.cwd === "string" ? path.resolve(payload.cwd) : process.cwd();
  const root = repoRoot(cwd);
  if (!root) return succeedStop();
  const changed = changedFiles(root);
  if (changed.error) fail([changed.error]);
  if (changed.files.length === 0) return succeedStop();
  const linted = changed.files.filter((file) => LINTED_EXTENSIONS.has(path.extname(file)));
  const failures = [lintFiles(root, linted), runRelatedTests(root, relatedTests(root, changed.files)), typecheck(root)];
  if (failures.some(Boolean)) fail(failures);
  succeedStop();
}

const payload = readPayload();
if (process.argv[2] === "post-tool") postTool(payload);
else if (process.argv[2] === "stop") stop(payload);
else fail(["Unknown hook mode; expected post-tool or stop."]);
