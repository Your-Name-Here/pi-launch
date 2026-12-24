import assert from "node:assert/strict";
import test from "node:test";
import { dashboardPiArgs, defaultDashboardOptions, readDashboardLocks } from "../dist/launch-options.js";

const args = (overrides, locks = {}, available = true) => dashboardPiArgs({ ...defaultDashboardOptions(), ...overrides }, locks, available);

test("dashboard session modes generate distinct Pi flags without creating sessions by ID", () => {
  assert.deepEqual(args({}), []);
  assert.deepEqual(args({ mode: "continue" }), ["--continue"]);
  assert.deepEqual(args({ mode: "resume" }), ["--resume"]);
  assert.deepEqual(args({ mode: "open", session: " abc " }), ["--session", "abc"]);
  assert.deepEqual(args({ inMemory: true, name: " Scratch " }), ["--no-session", "--name", "Scratch"]);
  assert.deepEqual(args({ inMemory: true, mode: "open", session: "abc" }), ["--no-session"]);
  assert.throws(() => args({ mode: "open" }), /existing session ID/);
  assert.throws(() => args({ mode: "open", session: "not-a-session.jsonl" }), /not a file path/);
});

test("native flags lock only matching controls; values and literal arguments do not lock controls", () => {
  assert.deepEqual(readDashboardLocks(["--model", "--continue", "--", "--session", "abc"]), {});
  const locks = readDashboardLocks(["-p", "-c", "-n", "CLI title", "--tools", "read,+tool_search"]);
  assert.deepEqual(locks, { mode: "-c", name: "CLI title", cliToolSearch: true, tools: "--tools" });
  assert.deepEqual(readDashboardLocks(["--tools", "+codemode"]), { cliCodemode: true, tools: "--tools" });
  assert.deepEqual(args({ inMemory: true, name: "TUI title", toolSearch: true }, locks), []);
  assert.deepEqual(readDashboardLocks(["--no-session"]), { mode: "--no-session", cliInMemory: true });
  assert.deepEqual(args({ toolSearch: true }, readDashboardLocks(["--exclude-tools", "tool_search"])), []);
  assert.deepEqual(args({ toolSearch: true }, {}, false), []);
  assert.deepEqual(args({ codemode: true }), ["--tools", "+codemode"]);
  assert.deepEqual(args({ toolSearch: true, codemode: true }), ["--tools", "+tool_search,+codemode"]);
});
