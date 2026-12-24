import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");

function packedFiles() {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const output = execFileSync(npm, ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: root,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  return JSON.parse(output)[0].files.map((file) => file.path);
}

test("npm package contains runtime launcher files", () => {
  const files = packedFiles();
  for (const expected of [
    "dist/cli.js",
    "extensions/pi-launch-companion/index.ts",
    "config.default.json",
  ]) {
    assert.ok(files.includes(expected), `npm package is missing ${expected}`);
  }
});

test("companion extension declares its Pi UI runtime dependency", () => {
  const packageJson = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.ok(packageJson.dependencies["@earendil-works/pi-tui"]);

  const companion = readFileSync(join(root, "extensions/pi-launch-companion/index.ts"), "utf8");
  assert.match(companion, /from "@earendil-works\/pi-tui"/);
});
