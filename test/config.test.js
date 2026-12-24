#!/usr/bin/env node
/**
 * Tests for config layering: loadConfigWithSource must report which layer
 * (local > user > default > built-in) supplied the config, so errors can name
 * the file a bad value came from and shadowing stays visible.
 */

import { test, describe, before, after } from "node:test";
import assert from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfigWithSource } from "../dist/config.js";

const CLI_PATH = resolve("dist/cli.js");
const REPO_ROOT = resolve(".");
const FIXTURE_ROOT = resolve("test/fixtures");
const PRELOAD = pathToFileURL(resolve("test/fixtures/basic-preload.mjs")).href;
let scratchDir;
let savedAppData;

function makeLayout(configs) {
  // Layout: <tmp>/dist  (moduleDir), <tmp>/config.json (local), <tmp>/config.default.json,
  // <tmp>/appdata/pi-launch/config.json (user via APPDATA).
  const root = mkdtempSync(join(tmpdir(), "pi-launch-config-"));
  mkdirSync(join(root, "dist"));
  mkdirSync(join(root, "appdata", "pi-launch"), { recursive: true });
  if (configs.local !== undefined) writeFileSync(join(root, "config.json"), JSON.stringify(configs.local));
  if (configs.default !== undefined) writeFileSync(join(root, "config.default.json"), JSON.stringify(configs.default));
  if (configs.user !== undefined) writeFileSync(join(root, "appdata", "pi-launch", "config.json"), JSON.stringify(configs.user));
  if (configs.localRaw !== undefined) writeFileSync(join(root, "config.json"), configs.localRaw);
  return { root, moduleDir: join(root, "dist"), appData: join(root, "appdata") };
}

function withRedirectedAppData(appData, fn) {
  savedAppData = process.env.APPDATA;
  process.env.APPDATA = appData;
  try {
    return fn();
  } finally {
    if (savedAppData === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = savedAppData;
  }
}

describe("loadConfigWithSource", () => {
  before(() => {
    scratchDir = mkdtempSync(join(tmpdir(), "pi-launch-config-tests-"));
  });

  after(() => {
    rmSync(scratchDir, { recursive: true, force: true });
  });

  test("local config wins over user config and is reported as the source", () => {
    const layout = makeLayout({
      local: { protectedExtensions: ["a"] },
      user: { protectedExtensions: ["b"] },
    });
    const loaded = withRedirectedAppData(layout.appData, () => loadConfigWithSource(layout.moduleDir));
    assert.strictEqual(loaded.source, "local");
    assert.strictEqual(loaded.sourcePath, join(layout.root, "config.json"));
    assert.deepStrictEqual(loaded.config.protectedExtensions, ["a"]);
  });

  test("falls back to user config when no local config exists", () => {
    const layout = makeLayout({ user: { protectedExtensions: ["b"] } });
    const loaded = withRedirectedAppData(layout.appData, () => loadConfigWithSource(layout.moduleDir));
    assert.strictEqual(loaded.source, "user");
    assert.strictEqual(loaded.sourcePath, join(layout.appData, "pi-launch", "config.json"));
    assert.deepStrictEqual(loaded.config.protectedExtensions, ["b"]);
  });

  test("corrupt local config falls through to the user config", () => {
    const layout = makeLayout({ localRaw: "{ not json", user: { protectedExtensions: ["b"] } });
    const loaded = withRedirectedAppData(layout.appData, () => loadConfigWithSource(layout.moduleDir));
    assert.strictEqual(loaded.source, "user");
  });

  test("shipped default config is used when local and user configs are absent", () => {
    const layout = makeLayout({ default: { protectedExtensions: ["c"] } });
    const loaded = withRedirectedAppData(layout.appData, () => loadConfigWithSource(layout.moduleDir));
    assert.strictEqual(loaded.source, "default");
    assert.strictEqual(loaded.config.protectedExtensions[0], "c");
  });

  test("reports built-in defaults when no config file exists", () => {
    const layout = makeLayout({});
    const loaded = withRedirectedAppData(layout.appData, () => loadConfigWithSource(layout.moduleDir));
    assert.strictEqual(loaded.source, "built-in");
    assert.strictEqual(loaded.sourcePath, undefined);
    assert.deepStrictEqual(loaded.config, { checkForUpdates: true, autoUpdate: false, protectedExtensions: [], theme: "default", profiles: {} });
  });
});

describe("config transparency in the CLI", () => {
  const localConfigPath = join(mkdtempSync(join(tmpdir(), "pi-launch-cli-config-")), "config.json");

  after(() => {
    rmSync(localConfigPath, { force: true });
  });

  test("fail-closed protected-extension error names the config file", () => {
    writeFileSync(localConfigPath, JSON.stringify({ protectedExtensions: ["missing-protected"] }));
    const result = spawnSync(process.execPath, ["--import", PRELOAD, CLI_PATH, "--list"], { encoding: "utf8", cwd: REPO_ROOT, timeout: 60000, env: { ...process.env, PI_LAUNCH_TEST_ROOT: FIXTURE_ROOT, PI_LAUNCH_CONFIG: localConfigPath } });
    assert.strictEqual(result.status, 1);
    assert.ok(result.stderr.includes('Protected extension not found: "missing-protected"'));
    assert.ok(result.stderr.includes("(from "));
    assert.ok(result.stderr.includes("config.json"));
  });

  test("--list shows the active config path", () => {
    rmSync(localConfigPath, { force: true });
    const result = spawnSync(process.execPath, ["--import", PRELOAD, CLI_PATH, "--list"], { encoding: "utf8", cwd: REPO_ROOT, timeout: 60000, env: { ...process.env, PI_LAUNCH_TEST_ROOT: FIXTURE_ROOT, PI_LAUNCH_CONFIG: localConfigPath } });
    assert.strictEqual(result.status, 0);
    assert.ok(result.stdout.includes("Config:"));
    assert.ok(result.stdout.includes("pi-launch") || result.stdout.includes("built-in defaults"));
  });
});
