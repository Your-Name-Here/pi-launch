import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";

const root = mkdtempSync(join(tmpdir(), "pi-launch-tui-test-"));
after(() => rmSync(root, { recursive: true, force: true }));
writeFileSync(join(root, "fake-pi.mjs"), `
  import { existsSync, readFileSync, writeFileSync } from 'node:fs';
  import { join } from 'node:path';
  const args = process.argv.slice(2);
  const ipc = process.env.PI_LAUNCH_IPC_DIR;
  const optionIndex = args.slice(0, args.indexOf('--')).indexOf('--agent-dir');
  const agent = optionIndex < 0 ? process.env.PI_CODING_AGENT_DIR : args[optionIndex + 1];
  const mcp = JSON.parse(readFileSync(join(agent, 'mcp.json'), 'utf8'));
  const theme = JSON.parse(readFileSync(join(agent, 'settings.json'), 'utf8')).theme;
  const hasTempAgent = ipc ? existsSync(join(ipc, 'agent')) : false;
  console.log('Pi child: ' + JSON.stringify({ args, agent, mcp, theme, ipc, hasTempAgent }));
  if (args.includes('--no-session') && ipc) writeFileSync(join(ipc, 'session-info.json'), JSON.stringify({ sessionId: 'ephemeral' }));
  if (process.env.TUI_TEST_SIGNAL) {
    process.on('SIGTERM', () => process.exit(143));
    process.on('SIGINT', () => process.exit(130));
    setInterval(() => {}, 1000);
  }
  if (process.env.TUI_TEST_RESTART && !args.includes('--session')) {
    const sessionFile = join(agent, 'test-session.jsonl');
    writeFileSync(sessionFile, '{}\\n');
    writeFileSync(join(ipc, 'restart-request.json'), JSON.stringify({
      type: 'restart', extensions: [join(agent, 'restart-extension.ts')],
      sessionId: 'test-session', sessionFile, sessionDir: agent, cwd: process.cwd(), passthroughArgs: [],
    }));
  }
`);
const mcp = { mcpServers: { github: { command: "github" }, postgres: { command: "postgres", enabled: false } } };
writeFileSync(join(root, "mcp.json"), JSON.stringify(mcp));
writeFileSync(join(root, "settings.json"), JSON.stringify({ theme: "tokyo-night" }));
writeFileSync(join(root, "restart-extension.ts"), "");

function run(args, key, { restart = false, mcpDisabled = false, inquirerOptions, launchChoice } = {}) {
  const result = spawnSync(process.execPath, ["--import", pathToFileURL(resolve("test/fixtures/tui-preload.mjs")).href, resolve("dist/cli.js"), ...args], {
    cwd: root,
    env: {
      ...process.env, PI_CODING_AGENT_DIR: root, TUI_TEST_ROOT: root, TUI_TEST_KEY: key ?? "",
      TUI_TEST_RESTART: restart ? "1" : "", TUI_TEST_MCP_DISABLED: mcpDisabled ? "1" : "",
      TUI_TEST_LAUNCH_CHOICE: launchChoice ?? (process.env.TUI_TEST_LAUNCH_CHOICE || ""),
      TUI_TEST_INQUIRER_OPTIONS: inquirerOptions ? JSON.stringify(inquirerOptions) : "",
    },
    encoding: "utf8",
    timeout: 15000,
  });
  assert.ifError(result.error);
  return result;
}

function childResult(stdout) {
  return JSON.parse(stdout.match(/^Pi child: (.+)$/m)?.[1]);
}

function runUntilSignal(args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, ["--import", pathToFileURL(resolve("test/fixtures/tui-preload.mjs")).href, resolve("dist/cli.js"), ...args], {
      cwd: root,
      env: { ...process.env, PI_CODING_AGENT_DIR: root, TUI_TEST_ROOT: root, TUI_TEST_KEY: "signal", TUI_TEST_SIGNAL: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let signalSent = false;
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      // Wait until the fake Pi has initialized its signal handler. This keeps
      // the test deterministic while still exercising the launcher's handler.
      if (!signalSent && stdout.includes("Pi child:")) {
        signalSent = true;
        child.kill("SIGTERM");
      }
    });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const timeout = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("signal test timed out")); }, 10000);
    child.once("error", (error) => { clearTimeout(timeout); reject(error); });
    child.once("close", (code, signal) => {
      clearTimeout(timeout);
      resolvePromise({ code, signal, stdout, stderr });
    });
  });
}

test("Blessed is opt-in and neither alias is parsed after --", () => {
  for (const [args, profiles, resources] of [
    [[], true, true], [["--select"], false, true], [["--profile", "work"], false, false],
    [["--tUi"], false, true], [["--", "literal", "--TUI", "--tui"], false, true],
  ]) {
    const result = run(args);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.includes("Inquirer profiles"), profiles);
    assert.equal(result.stdout.includes("Inquirer resources"), resources);
    assert.equal(result.stdout.includes("TUI imported"), false);
    const child = childResult(result.stdout);
    assertNormalAgent(child);
    assert.equal(JSON.parse(result.stdout.match(/^Discovery: (.+)$/m)[1]).agentDir, child.agent);
    if (args[0] === "--tUi") assert.ok(child.args.includes("--tUi"));
    if (args[0] === "--") assert.deepEqual(child.args.slice(-args.length), args);
  }
});

test("no-argument profile and all-extension choices intentionally bypass launch options", () => {
  for (const choice of ["work", "__ALL__"]) {
    const result = run([], undefined, { launchChoice: choice });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Inquirer profiles/);
    assert.doesNotMatch(result.stdout, /Inquirer resources|Launch Options/);
    const child = childResult(result.stdout);
    if (choice === "work") {
      assertNormalAgent(child);
      assert.ok(!child.args.includes("--continue"));
      assert.ok(!child.args.includes("--name"));
      assert.ok(!child.args.includes("--tools"));
    } else {
      assert.deepEqual(child.args, []);
      assert.doesNotMatch(result.stdout, /Starting Pi/);
    }
  }
});

test("Inquirer --select exposes dashboard launch options and forwards generated Pi arguments", () => {
  const result = run(["--select"], undefined, {
    inquirerOptions: { mode: "continue", name: "Inquirer session", toolSearch: true, codemode: true },
  });
  assert.equal(result.status, 0, result.stderr);
  const child = childResult(result.stdout);
  assertNormalAgent(child);
  const separator = child.args.indexOf("--");
  const native = child.args.slice(0, separator);
  const dashboardAt = native.indexOf("--continue");
  assert.deepEqual(native.slice(dashboardAt, dashboardAt + 5), [
    "--continue", "--name", "Inquirer session", "--tools", "+tool_search,+codemode",
  ]);
  assert.ok(native.includes("/extensions/locked.ts"));
  assert.ok(native.includes("--skill") && native.includes("/skills/skill.md"));
  assert.ok(native.includes("--prompt-template") && native.includes("/prompts/prompt.md"));
  assert.ok(native.includes("builtin:tool-search"));
  assert.ok(native.includes("builtin:codemode"));
});

test("Inquirer launch flow uses new-session defaults without adding dashboard flags", () => {
  const result = run(["--select"]);
  assert.equal(result.status, 0, result.stderr);
  const child = childResult(result.stdout);
  assertNormalAgent(child);
  const separator = child.args.indexOf("--");
  const native = child.args.slice(0, separator);
  assert.ok(!native.includes("--continue"));
  assert.ok(!native.includes("--resume"));
  assert.ok(!native.includes("--session"));
  assert.ok(!native.includes("--no-session"));
  assert.ok(!native.includes("--name"));
  assert.ok(!native.includes("--tools"));
});

test("Inquirer launch flow supports in-memory sessions and session names", () => {
  const result = run(["--select"], undefined, {
    inquirerOptions: { inMemory: true, name: "Scratch session", toolSearch: true, codemode: true },
  });
  assert.equal(result.status, 0, result.stderr);
  const child = childResult(result.stdout);
  assertNormalAgent(child);
  const native = child.args.slice(0, child.args.indexOf("--"));
  const at = native.indexOf("--no-session");
  assert.deepEqual(native.slice(at, at + 5), [
    "--no-session", "--name", "Scratch session", "--tools", "+tool_search,+codemode",
  ]);
});

test("Inquirer launch flow supports resume and open-by-session-ID modes", () => {
  for (const [mode, expected] of [["resume", ["--resume"]], ["open", ["--session", "existing-session"]]]) {
    const result = run(["--select"], undefined, {
      inquirerOptions: { mode, session: "existing-session" },
    });
    assert.equal(result.status, 0, `${mode}: ${result.stderr}`);
    const child = childResult(result.stdout);
    assertNormalAgent(child);
    const native = child.args.slice(0, child.args.indexOf("--"));
    const at = native.indexOf(expected[0]);
    assert.deepEqual(native.slice(at, at + expected.length), expected);
  }
});

test("Inquirer recovers from an invalid session ID before launching Pi", () => {
  const result = run(["--select"], undefined, {
    inquirerOptions: { mode: "open", sessionInputs: ["bad-session.jsonl", "recovered-session"] },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /not a file path/);
  const child = childResult(result.stdout);
  const native = child.args.slice(0, child.args.indexOf("--"));
  assert.deepEqual(native.slice(native.indexOf("--session"), native.indexOf("--session") + 2), ["--session", "recovered-session"]);
});

test("Inquirer cancellation does not launch Pi", () => {
  const result = run(["--select"], undefined, { inquirerOptions: { cancelAt: "name" } });
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /Starting Pi|Pi child:/);
});

test("Inquirer launch options never override explicit CLI controls", () => {
  const result = run(["--select", "--continue", "--name", "CLI name", "--tools", "read"], undefined, {
    inquirerOptions: { inMemory: true, mode: "resume", name: "prompt name", toolSearch: true, codemode: true },
  });
  assert.equal(result.status, 0, result.stderr);
  const child = childResult(result.stdout);
  assertNormalAgent(child);
  const native = child.args.slice(0, child.args.indexOf("--"));
  assert.ok(native.includes("--continue"));
  assert.ok(native.includes("CLI name"));
  assert.ok(native.includes("read"));
  assert.ok(!native.includes("--no-session"));
  assert.ok(!native.includes("--resume"));
  assert.ok(!native.includes("+tool_search"));
  assert.ok(!native.includes("+codemode"));
});

test("CLI help advertises the opt-in builder without importing Blessed", () => {
  const result = run(["--help"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /--tui, --TUI\s+Open the full-screen session builder/);
  assert.doesNotMatch(result.stdout, /TUI imported/);
});

test("--TUI diagnoses non-TTY streams and competing launcher modes before loading Blessed", () => {
  for (const flag of ["--tui", "--TUI"]) {
    const nonTty = run([flag]);
    assert.equal(nonTty.status, 1);
    assert.ok(nonTty.stderr.includes(`${flag} requires an interactive terminal`));
  }
  for (const args of [["--select"], ["--profile", "work"], ["--minimal"], ["-e", "locked"], ["--list"], ["--create-profile", "new"]]) {
    const result = run(["--TUI", ...args]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--TUI cannot be combined with/);
    assert.doesNotMatch(result.stdout, /TUI imported|Pi child/);
  }
});

function assertNormalAgent(child) {
  assert.equal(child.agent, root);
  assert.equal(child.theme, "tokyo-night");
  assert.deepEqual(child.mcp, mcp);
  assert.equal(child.hasTempAgent, false);
  assert.equal(existsSync(child.ipc), false, "companion IPC should be cleaned up after exit");
  const options = child.args.slice(0, child.args.indexOf("--"));
  for (const flag of ["--agent-dir", "--no-approve", "--session-dir"]) assert.ok(!options.includes(flag));
  assert.ok(options.includes("builtin:mcp"));
}

test("confirmation tears down Blessed and launches one Pi with the selected resources and literal passthrough", () => {
  const args = ["--tui", "--model", "my model", "--tui-mode", "regular", "--", "--resume", "--TUI", "prompt text", ""];
  const result = run(args, "enter");
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /Inquirer/);
  assert.match(result.stdout, /TUI imported\r?\nTUI destroyed\r?\nStarting Pi/);
  assert.equal(result.stdout.match(/Pi child:/g)?.length, 1);
  const child = childResult(result.stdout);
  assertNormalAgent(child);
  const separator = child.args.indexOf("--");
  assert.deepEqual(child.args.slice(0, 7), ["--no-extensions", "--model", "my model", "--tui-mode", "regular", "-e", "/extensions/locked.ts"]);
  assert.deepEqual(child.args.slice(separator), args.slice(args.indexOf("--")));
  assert.ok(!child.args.slice(0, separator).includes("--tui"));
  assert.deepEqual(child.args.slice(child.args.indexOf("--no-skills"), child.args.indexOf("--no-skills") + 6), [
    "--no-skills", "--skill", "/skills/skill.md", "--no-prompt-templates", "--prompt-template", "/prompts/prompt.md",
  ]);
});

test("dashboard launch options reach Pi before the literal separator and load tool search", () => {
  const result = run(["--tui", "--", "--continue", "literal"], "options");
  assert.equal(result.status, 0, result.stderr);
  const child = childResult(result.stdout);
  assertNormalAgent(child);
  const separator = child.args.indexOf("--");
  const native = child.args.slice(0, separator);
  const at = native.indexOf("--no-session");
  assert.deepEqual(native.slice(at, at + 5), ["--no-session", "--name", "Scratch session", "--tools", "+tool_search"]);
  assert.ok(native.includes("builtin:tool-search"));
  assert.deepEqual(child.args.slice(separator), ["--", "--continue", "literal"]);
  const relaunch = result.stdout.match(/^Reopen the builder with: (.+)$/m)[1];
  assert.match(relaunch, /--no-session/);
  assert.doesNotMatch(relaunch, /--session-id/);
});

test("direct launches preserve Pi arguments and their ordering exactly", () => {
  const args = [
    "--profile", "work",
    "--provider", "anthropic", "--model", "model with spaces",
    "-p", "prompt with spaces", "--verbose", "--verbose", "--session", "session-id",
    "--", "literal --flag", "quoted value", "",
  ];
  const result = run(args);
  assert.equal(result.status, 0, result.stderr);
  const child = childResult(result.stdout);
  assertNormalAgent(child);
  const separator = child.args.indexOf("--");
  const firstExtension = child.args.indexOf("-e");
  assert.deepEqual(child.args.slice(0, firstExtension), [
    "--no-extensions", "--provider", "anthropic", "--model", "model with spaces",
    "-p", "prompt with spaces", "--verbose", "--verbose", "--session", "session-id",
  ]);
  assert.ok(child.args.includes("builtin:mcp"));
  assert.deepEqual(child.args.slice(separator), ["--", "literal --flag", "quoted value", ""]);
});

test("dashboard never overwrites explicit session name, session mode or tool options", () => {
  const result = run(["--tui", "--session-id", "abc", "-n", "CLI name", "-t", "read"], "options-locked");
  assert.equal(result.status, 0, result.stderr);
  const child = childResult(result.stdout);
  assertNormalAgent(child);
  assert.ok(!child.args.includes("--no-session"));
  assert.ok(!child.args.includes("builtin:tool-search"));
  assert.ok(!child.args.includes("--tools"));
  assert.deepEqual(child.args.slice(1, 7), ["--session-id", "abc", "-n", "CLI name", "-t", "read"]);
});

test("managed launcher forwards termination signals and preserves the signal exit code", { skip: process.platform === "win32" }, async () => {
  const result = await runUntilSignal(["--profile", "work"]);
  assert.equal(result.signal, null, result.stderr);
  assert.equal(result.code, 143, result.stderr);
  assert.match(result.stdout, /Starting Pi/);
});

test("companion restart resumes with the same agent configuration and native arguments", () => {
  const result = run(["--profile", "work", "--no-mcp"], undefined, { restart: true });
  assert.equal(result.status, 0, result.stderr);
  const children = [...result.stdout.matchAll(/^Pi child: (.+)$/gm)].map((match) => JSON.parse(match[1]));
  assert.equal(children.length, 2, result.stdout);
  children.forEach((child) => {
    assertNormalAgent(child);
    assert.ok(child.args.includes("--no-mcp"));
  });
  const resumed = children[1].args;
  assert.ok(resumed.includes(join(root, "restart-extension.ts")));
  assert.ok(resumed.includes("/extensions/locked.ts"));
  assert.deepEqual(resumed.slice(resumed.indexOf("--session"), resumed.indexOf("--")), ["--session", join(root, "test-session.jsonl")]);
});

test("managed launches honor agent directory, trust flags and Pi's disabled MCP setting", () => {
  const customAgent = mkdtempSync(join(root, "other-agent-"));
  writeFileSync(join(customAgent, "settings.json"), JSON.stringify({ theme: "other-theme" }));
  writeFileSync(join(customAgent, "mcp.json"), JSON.stringify(mcp));
  const result = run(["--profile", "work", "--agent-dir", customAgent, "--no-approve"], undefined, { mcpDisabled: true });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.match(/^Discovery: (.+)$/m)[1]), { agentDir: customAgent, projectTrust: false });
  const child = childResult(result.stdout);
  assert.equal(child.agent, customAgent);
  assert.equal(child.theme, "other-theme");
  assert.equal(child.hasTempAgent, false);
  assert.ok(!child.args.includes("builtin:mcp"));
  assert.equal(child.args.filter((arg) => arg === "--agent-dir").length, 1);
  assert.equal(child.args.filter((arg) => arg === "--no-approve").length, 1);
});

test("retired MCP overrides are not applied or forwarded", () => {
  const removed = run(["--mcp-disabled", "postgres"]);
  assert.equal(removed.status, 1);
  assert.match(removed.stderr, /--mcp-disabled is no longer supported/);
  assert.doesNotMatch(removed.stdout, /Pi child/);

  const profile = run(["--profile", "legacy"]);
  assert.equal(profile.status, 0, profile.stderr);
  assert.match(profile.stderr, /legacy MCP overrides are no longer applied/);
  assertNormalAgent(childResult(profile.stdout));
});

test("cancellation tears down Blessed without launching Pi", () => {
  const result = run(["--TUI"], "quit");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /TUI imported\r?\nTUI destroyed/);
  assert.doesNotMatch(result.stdout, /Inquirer|Starting Pi|Pi child/);
});
