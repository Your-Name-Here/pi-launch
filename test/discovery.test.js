import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readCodemodePreference, readToolSearchPreference, resolveAgentDirectory, resolvePiInstallation } from "../dist/discovery.js";

test("agent directory resolution is deterministic and platform independent", () => {
  const root = mkdtempSync(join(tmpdir(), "pi-launch-discovery-"));
  const oldHome = process.env.HOME;
  const oldUserProfile = process.env.USERPROFILE;
  process.env.HOME = root;
  delete process.env.USERPROFILE;
  try {
    assert.equal(resolveAgentDirectory(root), root);
    assert.equal(resolveAgentDirectory("~"), root);
  } finally {
    if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome;
    if (oldUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = oldUserProfile;
    rmSync(root, { recursive: true, force: true });
  }
});

test("codemode preference follows Pi's defaultTools setting", () => {
  const root = mkdtempSync(join(tmpdir(), "pi-launch-codemode-settings-"));
  try {
    writeFileSync(join(root, "settings.json"), JSON.stringify({ defaultTools: ["read", "+codemode", "+tool_search"] }));
    assert.equal(readCodemodePreference(root), true);
    assert.equal(readToolSearchPreference(root), true);
    writeFileSync(join(root, "settings.json"), JSON.stringify({ defaultTools: ["read", "write"] }));
    assert.equal(readCodemodePreference(root), false);
    assert.equal(readToolSearchPreference(root), false);
    rmSync(join(root, "settings.json"));
    assert.equal(readCodemodePreference(root), undefined);
    writeFileSync(join(root, "settings.json"), "not json");
    assert.equal(readCodemodePreference(root), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("missing Pi installations fail with a useful error", () => {
  const root = mkdtempSync(join(tmpdir(), "pi-launch-no-pi-"));
  const oldHome = process.env.HOME;
  const oldUserProfile = process.env.USERPROFILE;
  process.env.HOME = root;
  delete process.env.USERPROFILE;
  try { assert.throws(() => resolvePiInstallation(), /Pi installation not found/); }
  finally {
    if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome;
    if (oldUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = oldUserProfile;
    rmSync(root, { recursive: true, force: true });
  }
});
