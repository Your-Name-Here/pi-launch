#!/usr/bin/env node
/**
 * Tests for hideResourcesFromDeselectedPackages: skills and prompt templates
 * from packages whose extensions were all deselected are removed from
 * interactive selection so Pi starts with them disabled.
 */

import { test, describe } from "node:test";
import assert from "node:assert";
import { hideResourcesFromDeselectedPackages } from "../dist/resource-filter.js";

function ext(identifier, packageRoot, path) {
  return {
    identifier,
    displayName: identifier,
    source: packageRoot ?? "auto",
    scope: "user",
    path: path ?? `${packageRoot}/index.ts`,
    enabled: true,
    origin: packageRoot ? "package" : "top-level",
    packageRoot,
  };
}

function skill(identifier, packageRoot, overrides = {}) {
  return {
    identifier,
    displayName: identifier,
    source: overrides.source ?? (packageRoot ? `pkg:${packageRoot}` : "auto"),
    scope: "user",
    path: overrides.path ?? `${packageRoot ?? "/skills"}/${identifier}/SKILL.md`,
    enabled: true,
    origin: packageRoot ? "package" : "top-level",
    packageRoot,
    ...overrides,
  };
}

describe("hideResourcesFromDeselectedPackages", () => {
  test("removes skills from a package whose extension was deselected", () => {
    const extensions = [ext("pi-intercom", "/npm/pi-intercom")];
    const skills = [skill("pi-intercom", "/npm/pi-intercom")];
    const { kept, removed } = hideResourcesFromDeselectedPackages(skills, extensions, []);
    assert.strictEqual(kept.length, 0);
    assert.strictEqual(removed.length, 1);
    assert.strictEqual(removed[0].identifier, "pi-intercom");
  });

  test("keeps skills from a package whose extension was selected", () => {
    const extensions = [ext("pi-intercom", "/npm/pi-intercom")];
    const skills = [skill("pi-intercom", "/npm/pi-intercom")];
    const { kept, removed } = hideResourcesFromDeselectedPackages(skills, extensions, [extensions[0].path]);
    assert.strictEqual(kept.length, 1);
    assert.strictEqual(removed.length, 0);
  });

  test("keeps skills when at least one extension of a multi-entry package is selected", () => {
    const a = ext("pi-polish-a", "/npm/pi-polish", "/npm/pi-polish/a.ts");
    const b = ext("pi-polish-b", "/npm/pi-polish", "/npm/pi-polish/b.ts");
    const skills = [skill("pi-polish", "/npm/pi-polish")];
    const { kept, removed } = hideResourcesFromDeselectedPackages(skills, [a, b], [b.path]);
    assert.strictEqual(kept.length, 1);
    assert.strictEqual(removed.length, 0);
  });

  test("removes skills when every extension of a multi-entry package is deselected", () => {
    const a = ext("pi-polish-a", "/npm/pi-polish", "/npm/pi-polish/a.ts");
    const b = ext("pi-polish-b", "/npm/pi-polish", "/npm/pi-polish/b.ts");
    const skills = [skill("pi-polish", "/npm/pi-polish")];
    const { kept, removed } = hideResourcesFromDeselectedPackages(skills, [a, b], []);
    assert.strictEqual(kept.length, 0);
    assert.strictEqual(removed.length, 1);
  });

  test("keeps skills from packages that provide no extensions", () => {
    const extensions = [ext("pi-intercom", "/npm/pi-intercom")];
    const skills = [skill("skill-only-pkg", "/npm/skill-only")];
    const { kept, removed } = hideResourcesFromDeselectedPackages(skills, extensions, []);
    assert.strictEqual(kept.length, 1);
    assert.strictEqual(removed.length, 0);
  });

  test("never removes auto-discovered (top-level) skills", () => {
    const extensions = [ext("todo", undefined, "/agent/extensions/todo/index.ts")];
    const skills = [
      skill("skill-creator", undefined, { path: "/agent/skills/skill-creator/SKILL.md" }),
      skill("agent-kanban", undefined, { path: "/home/.agents/skills/agent-kanban/SKILL.md" }),
    ];
    const { kept, removed } = hideResourcesFromDeselectedPackages(skills, extensions, []);
    assert.strictEqual(kept.length, 2);
    assert.strictEqual(removed.length, 0);
  });

  test("keeps package skills without packageRoot metadata", () => {
    const extensions = [ext("pi-intercom", "/npm/pi-intercom")];
    const orphan = skill("no-root", undefined, { origin: "package" });
    const { kept, removed } = hideResourcesFromDeselectedPackages([orphan], extensions, []);
    assert.strictEqual(kept.length, 1);
    assert.strictEqual(removed.length, 0);
  });

  test("applies the same rules to prompt templates", () => {
    const extensions = [ext("pi-intercom", "/npm/pi-intercom")];
    const prompts = [skill("intercom-prompt", "/npm/pi-intercom")];
    const { kept, removed } = hideResourcesFromDeselectedPackages(prompts, extensions, []);
    assert.strictEqual(kept.length, 0);
    assert.strictEqual(removed.length, 1);
  });

  test("does not link skills across different scopes of the same packageRoot", () => {
    const extensions = [{ ...ext("pi-intercom", "/npm/pi-intercom"), scope: "project" }];
    const skills = [skill("pi-intercom", "/npm/pi-intercom")]; // scope: "user"
    const { kept, removed } = hideResourcesFromDeselectedPackages(skills, extensions, []);
    assert.strictEqual(kept.length, 1);
    assert.strictEqual(removed.length, 0);
  });
});
