import { createRequire } from "node:module";
import { basename, dirname, join, relative, resolve } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { DiscoveredExtension, DiscoveredResource, DiscoveredResources, PackageManagerType, ResolvedResource, SettingsManagerConstructor } from "./types.js";

const require = createRequire(import.meta.url);

const home = () => process.env.USERPROFILE || process.env.HOME || ".";

export function resolveAgentDirectory(override = process.env.PI_CODING_AGENT_DIR): string {
  if (!override) return resolve(home(), ".pi", "agent");
  if (override === "~") return resolve(home());
  return /^~[\\/]/.test(override) ? resolve(home(), override.slice(2)) : resolve(override);
}

export function readBuiltinToolPreference(agentDir: string, toolName: "codemode" | "tool_search"): boolean | undefined {
  const settingsPath = join(agentDir, "settings.json");
  try {
    const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as { defaultTools?: unknown };
    if (!Array.isArray(settings.defaultTools) || !settings.defaultTools.every((tool) => typeof tool === "string")) {
      return undefined;
    }
    const tools = settings.defaultTools.map((tool) => tool.trim().toLowerCase());
    if (tools.includes(`+${toolName}`) || tools.includes(toolName)) return true;
    if (tools.includes(`-${toolName}`)) return false;
    // An explicitly configured default tool list that omits the tool disables it.
    return false;
  } catch {
    // Settings are user-owned and optional; malformed or unreadable settings must
    // not prevent pi-launch from starting.
    return undefined;
  }
}

export const readCodemodePreference = (agentDir: string) => readBuiltinToolPreference(agentDir, "codemode");
export const readToolSearchPreference = (agentDir: string) => readBuiltinToolPreference(agentDir, "tool_search");

export function resolvePiInstallation(): { cliPath: string; installRoot: string } {
  const installRoot = resolve(home(), ".pi", "agent", "install");
  const currentFile = join(installRoot, "current-version");
  if (!existsSync(currentFile)) throw new Error(`Pi installation not found: ${currentFile} does not exist`);

  const currentVersion = readFileSync(currentFile, "utf8").trim();
  const packageDir = join(installRoot, "releases", currentVersion, "node_modules", "@earendil-works", "pi-coding-agent");
  const packageJsonPath = join(packageDir, "package.json");
  if (!existsSync(packageJsonPath)) throw new Error(`Pi package.json not found at ${packageJsonPath}`);

  const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
  const binPath = typeof packageJson.bin === "string" ? packageJson.bin : packageJson.bin?.pi;
  if (!binPath) throw new Error("Pi does not declare a 'pi' bin entry");
  const cliPath = resolve(packageDir, binPath);
  if (!existsSync(cliPath)) throw new Error(`Pi CLI not found at ${cliPath}`);
  return { cliPath, installRoot };
}

async function loadPiSdk(): Promise<{
  SettingsManager: SettingsManagerConstructor;
  DefaultPackageManager: new (...args: unknown[]) => PackageManagerType;
  ProjectTrustStore?: new (agentDir: string) => { get(cwd: string): boolean | null };
  hasTrustRequiringProjectResources?: (cwd: string) => boolean;
}> {
  const { cliPath } = resolvePiInstallation();
  const indexPath = join(dirname(dirname(cliPath)), "index.js");
  const piModule = await import(pathToFileURL(indexPath).href);
  return piModule;
}

function mapResources(resources: ResolvedResource[], kind: "extension" | "skill" | "prompt"): DiscoveredResource[] {
  return resources.filter((resource) => resource.enabled).map((resource) => ({
    stableId: generateStableResourceIdentifier(resource, kind),
    identifier: generateResourceIdentifier(resource, kind),
    displayName: generateDisplayName(resource),
    source: resource.metadata.source,
    scope: resource.metadata.scope,
    path: resource.path,
    enabled: resource.enabled,
    origin: resource.metadata.origin,
    baseDir: resource.metadata.baseDir,
    packageRoot: resource.metadata.packageRoot,
  }));
}

export async function discoverResources(cwd: string, agentDir: string, projectTrustOverride?: boolean): Promise<DiscoveredResources> {
  const { SettingsManager, DefaultPackageManager, ProjectTrustStore, hasTrustRequiringProjectResources } = await loadPiSdk();
  const storedTrust = ProjectTrustStore ? new ProjectTrustStore(agentDir).get(cwd) : undefined;
  const projectTrust = projectTrustOverride ?? storedTrust;
  const trustPending = projectTrust == null && !!hasTrustRequiringProjectResources?.(cwd);
  const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: projectTrust ?? !trustPending });
  const builtinExtensions = ["mcp", "tool-search", "codemode"];
  const packageManager = new DefaultPackageManager({ cwd, agentDir, settingsManager, builtinExtensions });
  const resolved = await packageManager.resolve();
  const builtinPaths = new Set(builtinExtensions.map((name) => `builtin:${name}`));
  // Don't override a project's built-in disable if Pi may approve that project at startup.
  const builtinEnabled = (path: string) => !trustPending && resolved.extensions.some((resource) => resource.path === path && resource.enabled);
  return {
    extensions: mapResources(resolved.extensions.filter((resource) => !builtinPaths.has(resource.path)), "extension"),
    builtinMcpEnabled: builtinEnabled("builtin:mcp"),
    builtinToolSearchEnabled: builtinEnabled("builtin:tool-search"),
    builtinCodemodeEnabled: builtinEnabled("builtin:codemode"),
    toolSearchDefault: readToolSearchPreference(agentDir),
    codemodeDefault: readCodemodePreference(agentDir),
    skills: mapResources(resolved.skills, "skill"),
    prompts: mapResources(resolved.prompts, "prompt"),
  };
}

export async function discoverExtensions(cwd: string, agentDir: string): Promise<DiscoveredExtension[]> {
  return (await discoverResources(cwd, agentDir)).extensions;
}

function generateResourceIdentifier(ext: ResolvedResource, kind: "extension" | "skill" | "prompt"): string {
  const identifier = generateExtensionIdentifier(ext);
  if (kind === "prompt" && ext.metadata.origin === "package") {
    return `${identifier}/${basename(ext.path).replace(/\\.(md|txt)$/, "")}`;
  }
  return identifier;
}

function generateExtensionIdentifier(ext: ResolvedResource): string {
  const { metadata } = ext;
  if (metadata.origin === "package" && metadata.source.startsWith("npm:")) return metadata.source.replace("npm:", "");
  if (metadata.origin === "package" && metadata.source.startsWith("git:")) {
    const match = metadata.source.match(/([^/]+)(?:\.git)?$/);
    return match ? match[1]! : metadata.source;
  }
  if (metadata.origin === "top-level") {
    const pathParts = ext.path.split(/[\\/]/);
    const fileName = pathParts.pop() || "";
    if ((fileName === "index.ts" || fileName === "index.js" || fileName === "SKILL.md") && pathParts.length > 0) return pathParts[pathParts.length - 1]!;
    return fileName.replace(/\.ts$/, "").replace(/\.js$/, "");
  }
  if (metadata.origin === "package" && metadata.baseDir) {
    const dirName = metadata.baseDir.split(/[\\/]/).pop();
    if (dirName) return dirName;
  }
  const fileName = ext.path.split(/[\\/]/).pop() || "";
  return fileName.replace(/\.ts$/, "").replace(/\.js$/, "");
}

function generateStableResourceIdentifier(resource: ResolvedResource, kind: "extension" | "skill" | "prompt"): string {
  const identifier = generateResourceIdentifier(resource, kind);
  if (resource.metadata.origin === "package") {
    const root = resource.metadata.packageRoot ?? resource.metadata.baseDir;
    if (root) {
      const relativePath = relative(root, resource.path).replace(/\\/g, "/");
      return `package:${resource.metadata.source}:${relativePath}`;
    }
    return `package:${resource.metadata.source}:${identifier}`;
  }
  return `top-level:${resource.metadata.scope}:${kind}:${identifier}`;
}

function generateDisplayName(ext: ResolvedResource): string {
  if (ext.metadata.origin === "package" && ext.metadata.packageRoot) {
    const pkgJsonPath = join(ext.metadata.packageRoot, "package.json");
    if (existsSync(pkgJsonPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
        if (pkg.name) return pkg.name;
        if (pkg.displayName) return pkg.displayName;
      } catch { /* fallback to identifier */ }
    }
  }
  return generateExtensionIdentifier(ext);
}
