import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");

const npm = process.platform === "win32" ? "npm.cmd" : "npm";

function packedFiles() {
  const output = execFileSync(npm, ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: root,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  return JSON.parse(output)[0].files.map((file) => file.path);
}

function runInstalledBinary(binary, args, options) {
  return execFileSync(binary, args, {
    ...options,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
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

test("installed npm tarball can run the CLI and launch a fake Pi", () => {
  const scratch = mkdtempSync(join(tmpdir(), "pi-launch-package-smoke-"));
  const packDir = join(scratch, "pack");
  const projectDir = join(scratch, "project");
  const homeDir = join(scratch, "home");
  const agentDir = join(homeDir, ".pi", "agent");
  const releaseDir = join(agentDir, "install", "releases", "smoke", "node_modules", "@earendil-works", "pi-coding-agent");
  const configPath = join(scratch, "config.json");
  const fakeCli = join(releaseDir, "dist", "cli.js");
  try {
    for (const directory of [packDir, projectDir, releaseDir, dirname(fakeCli)]) mkdirSync(directory, { recursive: true });
    writeFileSync(join(projectDir, "package.json"), JSON.stringify({ name: "pi-launch-smoke", private: true }));
    writeFileSync(configPath, JSON.stringify({ checkForUpdates: false }));
    writeFileSync(join(agentDir, "install", "current-version"), "smoke\n");
    writeFileSync(join(releaseDir, "package.json"), JSON.stringify({ name: "@earendil-works/pi-coding-agent", type: "module", bin: { pi: "dist/cli.js" } }));
    writeFileSync(join(releaseDir, "index.js"), `
      export class SettingsManager { static create() { return {}; } }
      export class DefaultPackageManager { constructor() {} async resolve() { return { extensions: [], skills: [], prompts: [] }; } }
    `);
    writeFileSync(fakeCli, `
      const args = process.argv.slice(2);
      const companion = args.find((value) => value.includes("pi-launch-companion") && value.endsWith("index.ts"));
      if (!companion) throw new Error("installed companion extension was not passed to Pi");
      console.log(JSON.stringify({ prompt: args[args.indexOf("-p") + 1], companionExists: existsSync(companion) }));
    `);
    writeFileSync(fakeCli, `import { existsSync } from "node:fs";\n${readFileSync(fakeCli, "utf8")}`);

    const packed = JSON.parse(execFileSync(npm, ["pack", "--json", "--pack-destination", packDir], {
      cwd: root, encoding: "utf8", shell: process.platform === "win32",
    }))[0];
    const tarball = join(packDir, packed.filename);
    execFileSync(npm, ["install", "--no-package-lock", "--ignore-scripts", tarball], {
      cwd: projectDir, encoding: "utf8", shell: process.platform === "win32",
    });

    const installedPackage = join(projectDir, "node_modules", "pi-launch");
    assert.ok(existsSync(join(installedPackage, "extensions/pi-launch-companion/index.ts")));
    const binary = join(projectDir, "node_modules", ".bin", process.platform === "win32" ? "pi-launch.cmd" : "pi-launch");
    assert.match(runInstalledBinary(binary, ["--help"], { cwd: projectDir }), /Launch Pi with selected extensions/);
    const tuiImport = execFileSync(process.execPath, ["--input-type=module", "-e", "import('@earendil-works/pi-tui').then(({ truncateToWidth }) => { if (typeof truncateToWidth !== 'function') process.exit(1); console.log(truncateToWidth('ok', 10)); })"], {
      cwd: projectDir, encoding: "utf8",
    });
    assert.equal(tuiImport.trim(), "ok");
    const launch = runInstalledBinary(binary, ["--minimal", "-p", "tarball-smoke"], {
      cwd: projectDir,
      env: { ...process.env, HOME: homeDir, USERPROFILE: homeDir, PI_LAUNCH_CONFIG: configPath, PI_LAUNCH_NO_UPDATE_CHECK: "1" },
    });
    const result = JSON.parse(launch.split("\n").find((line) => line.startsWith("{")));
    assert.equal(result.prompt, "tarball-smoke");
    assert.equal(result.companionExists, true);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
