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
before(() => writeConfig());
after(() => rmSync(scratch, { recursive: true, force: true }));

test("help and version are available without Pi installed", () => {
  const help = run(["--help"]);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /Launch Pi with selected extensions/);
  const version = run(["--version"]);
  assert.equal(version.status, 0, version.stderr);
  assert.match(version.stdout, /pi-launch 0\.4\.0/);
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

test("manual interactive selection remains explicitly skipped", { skip: "requires a real interactive TTY" }, () => {});
