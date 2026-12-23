import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { discoverResources } from "../dist/discovery.js";

test("installed Pi SDK honors built-in MCP settings and project trust during discovery", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "pi-launch-discovery-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const agentDir = join(root, "agent");
  const cwd = join(root, "project");
  mkdirSync(agentDir);
  mkdirSync(cwd);

  const defaults = await discoverResources(cwd, agentDir);
  assert.equal(defaults.builtinMcpEnabled, true);
  assert.equal(defaults.builtinToolSearchEnabled, true);
  assert.ok(!defaults.extensions.some(({ path }) => path.startsWith("builtin:")));

  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ extensions: ["-builtin:mcp", "-builtin:tool-search"] }));
  const disabled = await discoverResources(cwd, agentDir);
  assert.equal(disabled.builtinMcpEnabled, false);
  assert.equal(disabled.builtinToolSearchEnabled, false);

  const project = join(cwd, ".pi");
  mkdirSync(join(project, "extensions"), { recursive: true });
  writeFileSync(join(project, "settings.json"), JSON.stringify({ extensions: ["+builtin:mcp"] }));
  writeFileSync(join(project, "extensions", "project-extension.ts"), "export default function () {}\n");
  const pending = await discoverResources(cwd, agentDir);
  assert.equal(pending.builtinMcpEnabled, false, "an unapproved project cannot re-enable MCP");
  assert.ok(!pending.extensions.some(({ identifier }) => identifier === "project-extension"));
  const approved = await discoverResources(cwd, agentDir, true);
  assert.equal(approved.builtinMcpEnabled, true);
  assert.ok(approved.extensions.some(({ identifier }) => identifier === "project-extension"));
  assert.equal((await discoverResources(cwd, agentDir, false)).builtinMcpEnabled, false);
});
