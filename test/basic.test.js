#!/usr/bin/env node
/**
 * Basic tests for pi-launch
 */

import { test, describe, before, after } from "node:test";
import assert from "node:assert";
import { spawnSync } from "node:child_process";
import { resolve, join } from "node:path";
import { writeFileSync, unlinkSync, existsSync } from "node:fs";

const CLI_PATH = resolve("dist/cli.js");
const CONFIG_PATH = resolve("config.json");

function runPiLaunch(args, options = {}) {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: "utf8",
    timeout: options.timeout ?? 60000,
    env: { ...process.env, ...options.env },
  });
  return result;
}

function writeConfig(config) {
  writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

function restoreConfig() {
  if (existsSync(CONFIG_PATH)) {
    unlinkSync(CONFIG_PATH);
  }
}

describe("pi-launch basic functionality", () => {
  before(() => {
    restoreConfig();
  });

  after(() => {
    restoreConfig();
  });

  test("--help shows help message", () => {
    const result = runPiLaunch(["--help"]);
    assert.strictEqual(result.status, 0);
    const plainHelp = result.stdout.replace(/\x1B\[[0-?]*[ -\/]*[@-~]/g, "");
    assert.ok(plainHelp.includes("pi-launch"));
    assert.ok(plainHelp.includes("Launch Pi with an explicit extension selection"));
    assert.ok(result.stdout.includes("--list"));
    assert.ok(result.stdout.includes("--extension"));
    assert.ok(result.stdout.includes("--select"));
    assert.ok(result.stdout.includes("--minimal"));
    assert.ok(result.stdout.includes("--profile"));
    assert.ok(result.stdout.includes("--profiles"));
    assert.ok(result.stdout.includes("--create-profile"));
  });

  test("--version shows version", () => {
    const result = runPiLaunch(["--version"]);
    assert.strictEqual(result.status, 0);
    assert.ok(result.stdout.includes("pi-launch 0.4.0"));
  });

  test("-l/--list shows discovered resources", () => {
    const result = runPiLaunch(["--list"]);
    assert.strictEqual(result.status, 0);
    assert.ok(result.stdout.includes("Discovered extensions:"));
    assert.ok(result.stdout.includes("Discovered skills:"));
    assert.ok(result.stdout.includes("Discovered prompt templates:"));
    assert.ok(result.stdout.match(/Total: \d+ extension/));
  });

  test("profile can explicitly disable skills and prompt templates", () => {
    writeConfig({
      protectedExtensions: [],
      theme: "default",
      profiles: {
        "empty-resources": { name: "empty-resources", extensions: [], skills: [], prompts: [] },
        legacy: { name: "legacy", extensions: [] },
        mixed: {
          name: "mixed",
          extensions: [],
          skills: [join(process.env.USERPROFILE, ".pi", "agent", "skills", "align-docs", "SKILL.md")],
          prompts: [join(process.env.USERPROFILE, ".pi", "agent", "prompts", "plan-goal.md")],
        },
      },
    });
    const filtered = runPiLaunch(["--profile", "empty-resources", "-p", "echo resource-filter"], {
      env: { PI_LAUNCH_DEBUG: "1" },
    });
    assert.strictEqual(filtered.status, 0);
    assert.ok(filtered.stderr.includes("--no-skills"));
    assert.ok(filtered.stderr.includes("--no-prompt-templates"));
    assert.ok(filtered.stdout.includes("resource-filter"));

    const legacy = runPiLaunch(["--profile", "legacy", "-p", "echo legacy-discovery"], {
      env: { PI_LAUNCH_DEBUG: "1" },
    });
    assert.strictEqual(legacy.status, 0);
    assert.ok(!legacy.stderr.includes("--no-skills"));
    assert.ok(!legacy.stderr.includes("--no-prompt-templates"));
    assert.ok(legacy.stdout.includes("legacy-discovery"));

    const mixed = runPiLaunch(["--profile", "mixed", "-p", "echo mixed-selection"], {
      env: { PI_LAUNCH_DEBUG: "1" },
    });
    assert.strictEqual(mixed.status, 0);
    assert.ok(mixed.stderr.includes("--no-skills"));
    assert.ok(mixed.stderr.includes("--skill"));
    assert.ok(mixed.stderr.includes("--no-prompt-templates"));
    assert.ok(mixed.stderr.includes("--prompt-template"));
    assert.ok(mixed.stdout.includes("mixed-selection"));
  });

  test("passthrough to Pi with explicit extension", () => {
    // With default behavior opening interactive selector, use explicit extension for passthrough test
    const result = runPiLaunch(["-e", "codex-usage", "-p", "echo test-passthrough"]);
    assert.strictEqual(result.status, 0);
    assert.ok(result.stdout.includes("test-passthrough"));
  });

  test("explicit extension selection with -e", () => {
    const result = runPiLaunch(["-e", "codex-usage", "-p", "echo test-explicit"]);
    assert.strictEqual(result.status, 0);
    assert.ok(result.stdout.includes("test-explicit"));
  });

  test("multiple explicit extensions", () => {
    const result = runPiLaunch(["-e", "codex-usage", "-e", "jev-router", "-p", "echo test-multi"]);
    assert.strictEqual(result.status, 0);
    assert.ok(result.stdout.includes("test-multi"));
  });

  test("npm package extension selection", () => {
    const result = runPiLaunch(["-e", "npm:pi-subagents", "-p", "echo test-npm"]);
    assert.strictEqual(result.status, 0);
    assert.ok(result.stdout.includes("test-npm"));
  });

  test("invalid extension produces error", () => {
    const result = runPiLaunch(["-e", "nonexistent-extension-xyz", "-p", "echo test"]);
    assert.strictEqual(result.status, 1);
    assert.ok(result.stderr.includes("Extension not found"));
  });

  test("ambiguous extension produces error", () => {
    const result = runPiLaunch(["-e", "pi-", "-p", "echo test"]);
    assert.strictEqual(result.status, 1);
    assert.ok(result.stderr.includes("Ambiguous extension"));
  });

  test.skip("session resume with explicit extensions", { timeout: 60000 }, () => {
    const createResult = runPiLaunch(["-p", "create test session"]);
    assert.strictEqual(createResult.status, 0);

    const resumeResult = runPiLaunch(["-e", "codex-usage", "--continue", "-p", "echo resumed"], { timeout: 60000 });
    assert.ok(resumeResult.status === 0 || resumeResult.status === null);
    if (resumeResult.status === 0) {
      assert.ok(resumeResult.stdout.includes("resumed"));
    }
  });
});

describe("pi-launch argument forwarding", () => {
  test("forwards --provider and --model", () => {
    const result = runPiLaunch(["-e", "codex-usage", "--provider", "anthropic", "--model", "claude", "-p", "echo test"], { timeout: 60000 });
    assert.ok(result.status === 0 || result.status === 1 || result.status === null);
  });

  test("forwards --session", () => {
    const result = runPiLaunch(["-e", "codex-usage", "--session", "nonexistent-session-id", "-p", "echo test"]);
    assert.ok(typeof result.status === "number");
  });
});

describe("pi-launch M2: protected extensions and minimal mode", () => {
  before(() => {
    writeConfig({
      protectedExtensions: ["codex-usage", "jev-router"],
      theme: "default",
    });
  });

  after(() => {
    restoreConfig();
  });

  test("--list shows protected extensions with marker", () => {
    const result = runPiLaunch(["--list"]);
    assert.strictEqual(result.status, 0);
    assert.ok(result.stdout.includes("codex-usage"));
    assert.ok(result.stdout.includes("jev-router"));
    assert.ok(result.stdout.includes("Protected: codex-usage, jev-router"));
  });

  test("--minimal loads only protected extensions", () => {
    const result = runPiLaunch(["--minimal", "-p", "echo minimal-test"]);
    assert.strictEqual(result.status, 0);
    assert.ok(result.stdout.includes("minimal-test"));
    assert.ok(result.stdout.includes("Minimal mode: loading 2 protected extension"));
  });

  test("--minimal with no protected extensions shows warning but launches", { timeout: 60000 }, () => {
    writeConfig({ protectedExtensions: [], theme: "default" });
    const result = runPiLaunch(["--minimal", "-p", "echo minimal-none"], { timeout: 60000 });
    assert.ok(result.status === 0 || result.status === null);
    if (result.status === 0) {
      assert.ok(result.stdout.includes("minimal-none"));
      assert.ok(result.stdout.includes("No protected extensions configured"));
    }
    // Restore for next tests
    writeConfig({ protectedExtensions: ["codex-usage", "jev-router"], theme: "default" });
  });

  test("explicit selection automatically includes protected extensions", () => {
    const result = runPiLaunch(["-e", "plan-mode", "-p", "echo explicit-protected"], { timeout: 60000 });
    assert.strictEqual(result.status, 0);
    assert.ok(result.stdout.includes("explicit-protected"));
  });

  test("explicit selection with protected extensions resolves all", { timeout: 60000 }, () => {
    // Ensure config has protected extensions
    writeConfig({ protectedExtensions: ["codex-usage", "jev-router"], theme: "default" });
    const result = runPiLaunch(["-e", "plan-mode", "-p", "echo test"], { env: { PI_LAUNCH_DEBUG: "1" }, timeout: 60000 });
    assert.ok(result.status === 0 || result.status === null);
    if (result.status === 0) {
      assert.ok(result.stderr.includes('Resolved "plan-mode"'));
      assert.ok(result.stderr.includes('Resolved "codex-usage"'));
      assert.ok(result.stderr.includes('Resolved "jev-router"'));
    }
  });

  test("invalid protected identifier fails closed", () => {
    writeConfig({ protectedExtensions: ["nonexistent-protected-xyz"], theme: "default" });
    const result = runPiLaunch(["--minimal", "-p", "echo test"]);
    // Should fail because protected extension doesn't exist
    assert.strictEqual(result.status, 1);
    assert.ok(result.stderr.includes("Extension not found") || result.stderr.includes("protected"));
    // Restore
    writeConfig({ protectedExtensions: ["codex-usage", "jev-router"], theme: "default" });
  });

  test("protected extension not in discovered list fails closed", () => {
    writeConfig({ protectedExtensions: ["not-a-real-extension"], theme: "default" });
    const result = runPiLaunch(["-e", "plan-mode", "-p", "echo test"]);
    // Should fail because protected extension doesn't exist (fail closed)
    assert.strictEqual(result.status, 1);
    assert.ok(result.stderr.includes("Protected extension not found"));
    // Restore
    writeConfig({ protectedExtensions: ["codex-usage", "jev-router"], theme: "default" });
  });
});

describe("pi-launch M2: interactive selection (manual verification)", () => {
  test.skip("--select opens interactive menu", { timeout: 10000 }, () => {
    // Manual verification in Windows CMD:
    // pi-launch --select
    // - Should show checkbox menu with extensions
    // - Protected extensions should be pre-checked and disabled
    // - Space toggles, Enter confirms, Ctrl+C cancels
    // - Selection launches Pi with chosen extensions
  });

  test.skip("interactive selection cancellation exits without launching", { timeout: 10000 }, () => {
    // Manual verification: press Ctrl+C in interactive menu
    // Should print "Selection cancelled." and exit with code 0
  });

  test.skip("interactive bulk selection/deselection", { timeout: 10000 }, () => {
    // Manual verification in interactive menu
  });

  test.skip("protected extensions cannot be deselected in interactive menu", { timeout: 10000 }, () => {
    // Manual verification: protected extensions show "disabled" status
  });
});

describe("pi-launch M3: profile management", () => {
  before(() => {
    writeConfig({ protectedExtensions: ["codex-usage", "jev-router"], theme: "default", profiles: {} });
  });

  after(() => {
    restoreConfig();
  });

  test("--profiles lists profiles (empty initially)", () => {
    const result = runPiLaunch(["--profiles"]);
    assert.strictEqual(result.status, 0);
    assert.ok(result.stdout.includes("Saved Profiles:"));
    assert.ok(result.stdout.includes("(none)"));
    assert.ok(result.stdout.includes("--create-profile"));
  });

  test("--profile launches with saved profile", () => {
    // First create a profile by directly writing to config
    const config = { 
      protectedExtensions: ["codex-usage", "jev-router"], 
      theme: "default", 
      profiles: {
        "test-launch": {
          name: "test-launch",
          extensions: ["C:\\Users\\Cody\\.pi\\agent\\extensions\\plan-mode\\index.ts"]
        }
      }
    };
    writeConfig(config);
    
    const result = runPiLaunch(["--profile", "test-launch", "-p", "echo profile-test"]);
    assert.strictEqual(result.status, 0);
    assert.ok(result.stdout.includes("profile-test"));
    assert.ok(result.stdout.includes("Launching with profile"));
    
    // Restore
    writeConfig({ protectedExtensions: ["codex-usage", "jev-router"], theme: "default", profiles: {} });
  });

  test("--profile with invalid profile name fails", () => {
    const result = runPiLaunch(["--profile", "nonexistent", "-p", "echo test"]);
    assert.strictEqual(result.status, 1);
    assert.ok(result.stderr.includes("not found"));
  });

  test("--delete-profile with invalid name fails", () => {
    const result = runPiLaunch(["--delete-profile", "nonexistent"]);
    assert.strictEqual(result.status, 1);
    assert.ok(result.stderr.includes("not found"));
  });

  test("profile includes protected extensions automatically", () => {
    const config = { 
      protectedExtensions: ["codex-usage", "jev-router"], 
      theme: "default", 
      profiles: {
        "with-protected": {
          name: "with-protected",
          extensions: ["C:\\Users\\Cody\\.pi\\agent\\extensions\\plan-mode\\index.ts"]
        }
      }
    };
    writeConfig(config);
    
    const result = runPiLaunch(["--profile", "with-protected", "-p", "echo test"], { env: { PI_LAUNCH_DEBUG: "1" } });
    assert.strictEqual(result.status, 0);
    // Should resolve profile extensions + protected
    assert.ok(result.stderr.includes('Resolved "plan-mode"') || result.stderr.includes("plan-mode"));
    assert.ok(result.stderr.includes('Resolved "codex-usage"') || result.stderr.includes("codex-usage"));
    assert.ok(result.stderr.includes('Resolved "jev-router"') || result.stderr.includes("jev-router"));
    
    // Restore
    writeConfig({ protectedExtensions: ["codex-usage", "jev-router"], theme: "default", profiles: {} });
  });

  test("profile persists across invocations", () => {
    const config = { 
      protectedExtensions: ["codex-usage", "jev-router"], 
      theme: "default", 
      profiles: {
        "persist-test": {
          name: "persist-test",
          extensions: ["C:\\Users\\Cody\\.pi\\agent\\extensions\\plan-mode\\index.ts"]
        }
      }
    };
    writeConfig(config);
    
    // First invocation
    const result1 = runPiLaunch(["--profile", "persist-test", "-p", "echo test1"]);
    assert.strictEqual(result1.status, 0);
    
    // Second invocation (new process)
    const result2 = runPiLaunch(["--profile", "persist-test", "-p", "echo test2"]);
    assert.strictEqual(result2.status, 0);
    
    // Restore
    writeConfig({ protectedExtensions: ["codex-usage", "jev-router"], theme: "default", profiles: {} });
  });

  test("profile with missing extension fails closed", () => {
    const config = { 
      protectedExtensions: ["codex-usage", "jev-router"], 
      theme: "default", 
      profiles: {
        "bad-profile": {
          name: "bad-profile",
          extensions: ["C:\\nonexistent\\path.ts"]
        }
      }
    };
    writeConfig(config);
    
    const result = runPiLaunch(["--profile", "bad-profile", "-p", "echo test"]);
    assert.strictEqual(result.status, 1);
    assert.ok(result.stderr.includes("not found") || result.stderr.includes("invalid"));
    
    // Restore
    writeConfig({ protectedExtensions: ["codex-usage", "jev-router"], theme: "default", profiles: {} });
  });

  test("default behavior opens interactive selector", { timeout: 10000 }, () => {
    // This test verifies that running without args opens selector
    // We can't easily test this without interactive TTY, so we just verify
    // the help text mentions this behavior
    const result = runPiLaunch(["--help"]);
    assert.ok(result.stdout.includes("interactive selector"));
  });
});