import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";

const root = resolve("test/fixtures");
const cli = resolve("dist/cli.js");
const scratch = mkdtempSync(join(tmpdir(), "pi-launch-basic-"));
const configPath = join(scratch, "config.json");
const preload = pathToFileURL(resolve("test/fixtures/basic-preload.mjs")).href;

function writeConfig(config = {}) { writeFileSync(configPath, JSON.stringify(config)); }
function run(args, options = {}) {
  return spawnSync(process.execPath, ["--import", preload, cli, ...args], {
    cwd: scratch,
    encoding: "utf8",
    timeout: options.timeout ?? 10000,
    env: { ...process.env, PI_LAUNCH_TEST_ROOT: root, PI_LAUNCH_CONFIG: configPath, ...(options.env ?? {}) },
  });
}
function runWithoutPi(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: scratch,
    encoding: "utf8",
    timeout: 10000,
    env: {
      ...process.env,
      HOME: scratch,
      USERPROFILE: scratch,
      APPDATA: join(scratch, "appdata"),
      PI_LAUNCH_CONFIG: join(scratch, "missing-config.json"),
    },
  });
}
before(() => writeConfig());
after(() => rmSync(scratch, { recursive: true, force: true }));

test("help and version are available without Pi installed", () => {
  for (const [flag, pattern] of [["--help", /Launch Pi with selected extensions/], ["--version", /pi-launch 0\.4\.0/]]) {
    const result = runWithoutPi([flag]);
    assert.equal(result.status, 0, `${flag}: ${result.stderr}`);
    assert.match(result.stdout, pattern);
  }
});

test("list uses fixture discovery", () => {
  const result = run(["--list"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /codex-usage/);
  assert.match(result.stdout, /Discovered skills/);
  assert.match(result.stdout, /Total: 4 extension/);
});

test("explicit extensions and protected extensions launch the fake Pi", () => {
  writeConfig({ protectedExtensions: ["codex-usage"] });
  const result = run(["-e", "plan-mode", "-p", "fixture prompt"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /fixture prompt/);
});

test("profiles filter resources and persist through separate invocations", () => {
  writeConfig({ profiles: { work: { name: "work", extensions: [join(root, "extensions/plan-mode.ts")], skills: [], prompts: [] } } });
  const result = run(["--profile", "work", "-p", "profile prompt"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /profile prompt/);
  const listed = run(["--profiles"]);
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stdout, /work/);
});

test("invalid and ambiguous extension selections fail closed", () => {
  let result = run(["-e", "does-not-exist", "-p", "x"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Extension not found/);
  result = run(["-e", "p", "-p", "x"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Ambiguous extension/);
});

test("discovery failures fail the launcher before starting Pi", () => {
  const result = run(["--list"], { env: { PI_LAUNCH_DISCOVERY_FAILURE: "1" } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /fixture discovery failed/);
  assert.doesNotMatch(result.stdout, /fake pi/);
});

test("managed launches preserve the child exit code", () => {
  const result = run(["-e", "plan-mode", "-p", "exit test"], { env: { PI_LAUNCH_TEST_EXIT_CODE: "7" } });
  assert.equal(result.status, 7, result.stderr);
  assert.match(result.stdout, /exit test/);
});

test("manual interactive selection remains explicitly skipped", { skip: "requires a real interactive TTY" }, () => {});
