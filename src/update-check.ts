import { execFileSync, spawnSync } from "node:child_process";
import chalk from "chalk";
import type { LauncherConfig } from "./types.js";

const PACKAGE_NAME = "@earendil-works/pi-coding-agent";
const CHANGELOG_BASE = "https://github.com/earendil-works/pi/releases/tag/v";

function versionParts(version: string): number[] {
  const match = version.trim().replace(/^v/, "").match(/^(\d+)\.(\d+)\.(\d+)/);
  return match ? match.slice(1).map(Number) : [];
}

function isNewerVersion(current: string, latest: string): boolean {
  const currentParts = versionParts(current);
  const latestParts = versionParts(latest);
  if (currentParts.length !== 3 || latestParts.length !== 3) return false;
  for (let index = 0; index < 3; index += 1) {
    if (latestParts[index]! !== currentParts[index]!) return latestParts[index]! > currentParts[index]!;
  }
  return false;
}

function readLatestVersion(): string {
  if (process.platform === "win32") {
    return execFileSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `npm view ${PACKAGE_NAME} version`], {
      encoding: "utf8",
      timeout: 15_000,
      windowsHide: true,
    }).trim();
  }
  return execFileSync("npm", ["view", PACKAGE_NAME, "version"], {
    encoding: "utf8",
    timeout: 15_000,
  }).trim();
}

export function checkForPiUpdate(
  config: LauncherConfig,
  cliPath: string,
  installRoot: string,
): boolean {
  let currentVersion: string;
  let latestVersion: string;
  try {
    currentVersion = execFileSync(process.execPath, [cliPath, "--version"], {
      encoding: "utf8",
      timeout: 10_000,
      windowsHide: true,
    }).trim();
    latestVersion = readLatestVersion();
  } catch (error) {
    if (process.env.PI_LAUNCH_DEBUG) {
      console.error(chalk.gray(`[pi-launch] Pi version check skipped: ${error instanceof Error ? error.message : String(error)}`));
    }
    return false;
  }

  if (!isNewerVersion(currentVersion, latestVersion)) return false;

  console.warn(chalk.yellow(`A newer Pi version is available: ${currentVersion} → ${latestVersion}`));
  console.warn(chalk.gray(`${CHANGELOG_BASE}${latestVersion}`));

  if (!config.autoUpdate) return false;

  console.log(chalk.cyan(`Updating Pi to ${latestVersion}...`));
  const result = spawnSync(process.execPath, [cliPath, "update", "pi"], {
    stdio: "inherit",
    env: { ...process.env, PI_MANAGED_INSTALL_ROOT: installRoot },
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Pi self-update failed with exit code ${result.status ?? "unknown"}`);
  return true;
}
