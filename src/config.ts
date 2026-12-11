import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { LauncherConfig } from "./types.js";

export function getUserConfigPath(): string {
  const configRoot = process.env.APPDATA || join(homedir(), ".config");
  return join(configRoot, "pi-launch", "config.json");
}

export function loadConfig(moduleDir = dirname(fileURLToPath(import.meta.url))): LauncherConfig {
  const localConfigPath = resolve(moduleDir, "..", "config.json");
  const userConfigPath = getUserConfigPath();
  const defaultConfigPath = resolve(moduleDir, "..", "config.default.json");

  for (const path of [localConfigPath, userConfigPath, defaultConfigPath]) {
    if (existsSync(path)) {
      try {
        const config = JSON.parse(readFileSync(path, "utf8"));
        return {
          autoUpdate: config.autoUpdate === true,
          protectedExtensions: Array.isArray(config.protectedExtensions) ? config.protectedExtensions : [],
          theme: typeof config.theme === "string" ? config.theme : "default",
          profiles: config.profiles && typeof config.profiles === "object" ? config.profiles : {},
        };
      } catch {
        // Try the next configuration source.
      }
    }
  }

  return { autoUpdate: false, protectedExtensions: [], theme: "default", profiles: {} };
}

export function saveConfig(config: LauncherConfig, moduleDir = dirname(fileURLToPath(import.meta.url))): void {
  const localConfigPath = resolve(moduleDir, "..", "config.json");
  const configPath = existsSync(localConfigPath) ? localConfigPath : getUserConfigPath();
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify(config, null, 2));
}
