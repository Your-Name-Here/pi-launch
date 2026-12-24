import test from "node:test";
import assert from "node:assert/strict";
import { profileReferences, resolveProfileReferences } from "../dist/profile-resources.js";

const resource = (stableId, identifier, path) => ({
  stableId, identifier, displayName: identifier, source: "local", scope: "user", path,
  enabled: true, origin: "top-level",
});

test("profile references use stable identifiers and resolve on another machine", () => {
  const discovered = [resource("top-level:user:extension:plan-mode", "plan-mode", "/home/alice/.pi/agent/extensions/plan-mode/index.ts")];
  const saved = profileReferences(discovered, [discovered[0].path]);
  assert.deepEqual(saved, ["top-level:user:extension:plan-mode"]);

  const onLinux = [resource("top-level:user:extension:plan-mode", "plan-mode", "/home/bob/.pi/agent/extensions/plan-mode/index.ts")];
  assert.deepEqual(resolveProfileReferences(saved, onLinux, "extensions").paths, [onLinux[0].path]);
});

test("legacy Windows paths migrate using the resource name", () => {
  const discovered = [resource("top-level:user:skill:align-docs", "align-docs", "/home/bob/.agents/skills/align-docs/SKILL.md")];
  const result = resolveProfileReferences(["C:\\Users\\Alice\\.agents\\skills\\align-docs\\SKILL.md"], discovered, "skills");
  assert.deepEqual(result.paths, [discovered[0].path]);
  assert.deepEqual(result.identifiers, [discovered[0].stableId]);
});

test("missing resources produce actionable diagnostics", () => {
  assert.throws(
    () => resolveProfileReferences(["top-level:user:extension:missing"], [], "extensions"),
    /Recreate or edit the profile after installing the missing resource/,
  );
});
