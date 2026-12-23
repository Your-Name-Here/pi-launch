import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { LauncherConfig, McpServerConfig } from "./types.js";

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
  const userConfigPath = getUserConfigPath();
  const defaultConfigPath = resolve(moduleDir, "..", "config.default.json");

  const candidates: Array<{ path: string; source: "local" | "user" | "default" }> = [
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

  return { config: { autoUpdate: false, protectedExtensions: [], theme: "default", profiles: {} }, source: "built-in" };
}

export function loadConfig(moduleDir = dirname(fileURLToPath(import.meta.url))): LauncherConfig {
  return loadConfigWithSource(moduleDir).config;
}

export function saveConfig(config: LauncherConfig, moduleDir = dirname(fileURLToPath(import.meta.url))): void {
  const localConfigPath = resolve(moduleDir, "..", "config.json");
  const configPath = existsSync(localConfigPath) ? localConfigPath : getUserConfigPath();
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify(config, null, 2));
}

export interface DiscoveredMcpServers {
  servers: Record<string, McpServerConfig>;
  names: string[];
}

function readMcpServers(path: string): Record<string, McpServerConfig> {
  if (!existsSync(path)) return {};
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { mcpServers?: unknown };
    if (!parsed.mcpServers || typeof parsed.mcpServers !== "object" || Array.isArray(parsed.mcpServers)) return {};
    return Object.fromEntries(
      Object.entries(parsed.mcpServers).filter(([, value]) => value && typeof value === "object" && !Array.isArray(value)),
    ) as Record<string, McpServerConfig>;
  } catch {
    return {};
  }
}

/**
 * Discover and merge MCP servers exactly as Pi's two mcp.json scopes do.
 * Project entries replace global entries, except a project-only override containing
 * only enabled/exposure/toolExposure, which augments the matching global entry.
 */
export function discoverMcpServers(agentDir: string, cwd: string): DiscoveredMcpServers {
  const globalServers = readMcpServers(join(agentDir, "mcp.json"));
  const projectServers = readMcpServers(join(cwd, ".pi", "mcp.json"));
  const servers: Record<string, McpServerConfig> = { ...globalServers };

  for (const [name, projectConfig] of Object.entries(projectServers)) {
    const isOverride =
      !!globalServers[name] &&
      !["command", "url", "type"].some((key) => Object.prototype.hasOwnProperty.call(projectConfig, key));
    servers[name] = isOverride ? { ...globalServers[name], ...projectConfig } : projectConfig;
  }

  return { servers, names: Object.keys(servers).sort((a, b) => a.localeCompare(b)) };
}

/** Backward-compatible name used by older callers. */
export function discoverMcpservers(agentDir: string, cwd: string): string[] {
  return discoverMcpServers(agentDir, cwd).names;
}

export function generateSessionMcpConfig(
  servers: Record<string, McpServerConfig>,
  disabledMcp: string[],
): { mcpServers: Record<string, McpServerConfig> } {
  const disabled = new Set(disabledMcp);
  return {
    mcpServers: Object.fromEntries(
      Object.entries(servers)
        .filter(([name]) => !disabled.has(name))
        .map(([name, config]) => [name, { ...config, enabled: true }] as const),
    ),
  };
}
