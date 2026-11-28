import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const hookSource = path.join(projectRoot, ".codex", "hooks", "agent-hook.mjs");

function command(command, args, cwd, env = {}) {
  return spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...env, FORCE_COLOR: "0", NO_COLOR: "1" },
  });
}

function writeExecutable(file, source) {
  writeFileSync(file, `#!/usr/bin/env node\n${source}`);
  chmodSync(file, 0o755);
}

function repoFixture() {
  const root = mkdtempSync(path.join(projectRoot, ".codex", ".tmp-agent-hooks-"));
  mkdirSync(path.join(root, ".codex", "hooks"), { recursive: true });
  mkdirSync(path.join(root, "bin"), { recursive: true });
  mkdirSync(path.join(root, "scripts"), { recursive: true });
  mkdirSync(path.join(root, "src"), { recursive: true });
  cpSync(hookSource, path.join(root, ".codex", "hooks", "agent-hook.mjs"));
  writeExecutable(
    path.join(root, "bin", "eslint"),
    `import { readFileSync } from "node:fs";
const files = process.argv.slice(2).filter((value) => value !== "--quiet");
const broken = files.find((file) => readFileSync(file, "utf8").includes("HOOK_LINT_ERROR"));
if (broken) { console.error(\`${"${broken}"}: lint marker\`); process.exit(1); }
`,
  );
  writeExecutable(
    path.join(root, "bin", "astro"),
    `import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
function files(dir) { return readdirSync(dir, { withFileTypes: true }).flatMap((item) => item.name === ".git" ? [] : item.isDirectory() ? files(path.join(dir, item.name)) : [path.join(dir, item.name)]); }
const marker = ["HOOK", "TYPE", "ERROR"].join("_");
const broken = files(process.cwd()).find((file) => readFileSync(file, "utf8").includes(marker));
if (broken) { console.error(\`${"${path.relative(process.cwd(), broken)}"}: type marker\`); process.exit(1); }
`,
  );
  writeFileSync(path.join(root, "src", "clean.ts"), "export const clean = true;\n");
  writeFileSync(path.join(root, "README.md"), "clean\n");
  command("git", ["init", "-q"], root);
  command("git", ["config", "user.email", "hooks@example.test"], root);
  command("git", ["config", "user.name", "Hook Test"], root);
  command("git", ["add", "."], root);
  command("git", ["commit", "-qm", "fixture"], root);
  return root;
}

function runHook(root, mode, payload, env = {}) {
  return spawnSync(process.execPath, [path.join(root, ".codex", "hooks", "agent-hook.mjs"), mode], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, CODEX_HOOK_TEST_BIN_DIR: path.join(root, "bin"), ...env },
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}

function patchPayload(root, headers, cwd = root) {
  return {
    cwd,
    tool_name: "apply_patch",
    tool_input: { command: `*** Begin Patch\n${headers.join("\n")}\n*** End Patch` },
  };
}

function withRepo(run) {
  const root = repoFixture();
  try {
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("post-tool reports a broken edited file on stderr with exit 2", () =>
  withRepo((root) => {
    writeFileSync(path.join(root, "src", "broken.ts"), "HOOK_LINT_ERROR\n");
    const result = runHook(root, "post-tool", patchPayload(root, ["*** Add File: src/broken.ts"]));
    assert.equal(result.status, 2);
    assert.match(result.stderr, /src\/broken\.ts: lint marker/u);
    assert.equal(result.stdout, "");
  }));

test("post-tool accepts clean, skipped, nonexistent and path-less payloads", () =>
  withRepo((root) => {
    assert.equal(runHook(root, "post-tool", patchPayload(root, ["*** Update File: src/clean.ts"])).status, 0);
    assert.equal(runHook(root, "post-tool", patchPayload(root, ["*** Update File: README.md"])).status, 0);
    assert.equal(runHook(root, "post-tool", patchPayload(root, ["*** Update File: src/missing.ts"])).status, 0);
    assert.equal(runHook(root, "post-tool", {}).status, 0);
    assert.equal(runHook(root, "post-tool", "not json").status, 0);
    assert.equal(runHook(root, "post-tool", { tool_input: { command: "no patch headers" } }).status, 0);
  }));

test("post-tool handles multi-file patches, moves and subdirectory cwd", () =>
  withRepo((root) => {
    writeFileSync(path.join(root, "src", "second.ts"), "HOOK_LINT_ERROR\n");
    const multi = runHook(
      root,
      "post-tool",
      patchPayload(root, ["*** Update File: src/clean.ts", "*** Add File: src/second.ts"]),
    );
    assert.equal(multi.status, 2);
    assert.match(multi.stderr, /src\/second\.ts/u);
    const subdir = path.join(root, "scripts");
    const moved = runHook(root, "post-tool", patchPayload(root, ["*** Move to: ../src/second.ts"], subdir));
    assert.equal(moved.status, 2);
    assert.match(moved.stderr, /src\/second\.ts/u);
  }));

test("post-tool skips a broken file belonging to another repository", () =>
  withRepo((root) => {
    const other = repoFixture();
    try {
      const broken = path.join(other, "src", "foreign.ts");
      writeFileSync(broken, "HOOK_LINT_ERROR\n");
      assert.equal(runHook(root, "post-tool", patchPayload(root, [`*** Update File: ${broken}`])).status, 0);
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  }));

test("stop catches an edit that bypassed post-tool and retry guard releases it", () =>
  withRepo((root) => {
    writeFileSync(path.join(root, "src", "clean.ts"), "HOOK_LINT_ERROR\n");
    const blocked = runHook(root, "stop", { cwd: root, stop_hook_active: false });
    assert.equal(blocked.status, 2);
    assert.match(blocked.stderr, /src\/clean\.ts: lint marker/u);
    const retried = runHook(root, "stop", { cwd: root, stop_hook_active: true });
    assert.equal(retried.status, 0);
    assert.equal(retried.stdout, "{}\n");
  }));

test("stop succeeds without changed files and checks the payload checkout", () =>
  withRepo((root) => {
    const clean = runHook(root, "stop", { cwd: root, stop_hook_active: false }, { CODEX_PROJECT_DIR: "/missing" });
    assert.equal(clean.status, 0);
    assert.equal(clean.stdout, "{}\n");
    writeFileSync(path.join(root, "src", "clean.ts"), "HOOK_TYPE_ERROR\n");
    const fromSubdir = runHook(root, "stop", { cwd: path.join(root, "scripts"), stop_hook_active: false });
    assert.equal(fromSubdir.status, 2);
    assert.match(fromSubdir.stderr, /src\/clean\.ts: type marker/u);
  }));

test("stop runs directly related behavioural tests", () =>
  withRepo((root) => {
    writeFileSync(path.join(root, "scripts", "module.mjs"), "export const value = 'bad';\n");
    writeFileSync(
      path.join(root, "scripts", "module.test.mjs"),
      "import { value } from './module.mjs';\nif (value !== 'good') throw new Error('behaviour marker');\n",
    );
    command("git", ["add", "."], root);
    command("git", ["commit", "-qm", "related test"], root);
    writeFileSync(path.join(root, "scripts", "module.mjs"), "export const value = 'still-bad';\n");
    const result = runHook(root, "stop", { cwd: root, stop_hook_active: false });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Related tests failed/u);
    assert.match(result.stderr, /behaviour marker/u);
  }));

test("missing linter or typechecker cannot pass silently", () =>
  withRepo((root) => {
    writeFileSync(path.join(root, "src", "broken.ts"), "HOOK_LINT_ERROR\n");
    rmSync(path.join(root, "bin", "eslint"));
    const lint = runHook(root, "post-tool", patchPayload(root, ["*** Add File: src/broken.ts"]));
    assert.equal(lint.status, 2);
    assert.match(lint.stderr, /Required hook tool is missing/u);
    writeFileSync(path.join(root, "README.md"), "changed\n");
    rmSync(path.join(root, "bin", "astro"));
    const types = runHook(root, "stop", { cwd: root, stop_hook_active: false });
    assert.equal(types.status, 2);
    assert.match(types.stderr, /Required hook tool is missing/u);
  }));

test("tracked config commands resolve the hook from a worktree", () =>
  withRepo((root) => {
    const config = JSON.parse(readFileSync(path.join(projectRoot, ".codex", "hooks.json"), "utf8"));
    const commands = [config.hooks.PostToolUse[0].hooks[0].command, config.hooks.Stop[0].hooks[0].command];
    assert.ok(commands.every((value) => value.includes("git rev-parse --show-toplevel")));
    assert.ok(existsSync(path.join(root, ".codex", "hooks", "agent-hook.mjs")));
  }));
