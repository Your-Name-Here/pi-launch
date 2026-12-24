import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { LauncherConfig } from "./types.js";

export function getUserConfigPath(): string {
  const configRoot = process.env.APPDATA || join(homedir(), ".config");
  return join(configRoot, "pi-launch", "config.json");
}

export interface LoadedConfig {
  config: LauncherConfig;
  /** File the config was loaded from; absent when no config file exists. */
  sourcePath?: string;
  /** Which layer won: local (repo-local) > user (APPDATA) > default > built-in. */
  source: "local" | "user" | "default" | "built-in";
}

export function loadConfigWithSource(moduleDir = dirname(fileURLToPath(import.meta.url))): LoadedConfig {
  const localConfigPath = resolve(moduleDir, "..", "config.json");
  const configuredPath = process.env.PI_LAUNCH_CONFIG;
  const userConfigPath = getUserConfigPath();
  const defaultConfigPath = resolve(moduleDir, "..", "config.default.json");

  const candidates: Array<{ path: string; source: "local" | "user" | "default" }> = [
    ...(configuredPath ? [{ path: resolve(configuredPath), source: "local" as const }] : []),
    { path: localConfigPath, source: "local" },
    { path: userConfigPath, source: "user" },
    { path: defaultConfigPath, source: "default" },
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate.path)) continue;
    try {
      const config = JSON.parse(readFileSync(candidate.path, "utf8"));
      return {
        config: {
          checkForUpdates: config.checkForUpdates !== false,
          autoUpdate: config.autoUpdate === true,
          protectedExtensions: Array.isArray(config.protectedExtensions) ? config.protectedExtensions : [],
          theme: typeof config.theme === "string" ? config.theme : "default",
          profiles: config.profiles && typeof config.profiles === "object" ? config.profiles : {},
        },
        sourcePath: candidate.path,
        source: candidate.source,
      };
    } catch {
      // Try the next configuration source.
    }
  }

  return { config: { checkForUpdates: true, autoUpdate: false, protectedExtensions: [], theme: "default", profiles: {} }, source: "built-in" };
}

export function loadConfig(moduleDir = dirname(fileURLToPath(import.meta.url))): LauncherConfig {
  return loadConfigWithSource(moduleDir).config;
}

export function saveConfig(config: LauncherConfig, moduleDir = dirname(fileURLToPath(import.meta.url))): void {
  const localConfigPath = resolve(moduleDir, "..", "config.json");
  const configuredPath = process.env.PI_LAUNCH_CONFIG ? resolve(process.env.PI_LAUNCH_CONFIG) : undefined;
  const configPath = configuredPath ?? (existsSync(localConfigPath) ? localConfigPath : getUserConfigPath());
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify(config, null, 2));
}
