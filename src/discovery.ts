import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { DiscoveredExtension, DiscoveredResource, DiscoveredResources, PackageManagerType, ResolvedResource, SettingsManagerConstructor } from "./types.js";

const require = createRequire(import.meta.url);

export function resolvePiInstallation(): { cliPath: string; agentDir: string; installRoot: string } {
  const agentDir = resolve(process.env.USERPROFILE || process.env.HOME || ".", ".pi", "agent");
  const installRoot = join(agentDir, "install");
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
  return { cliPath, agentDir, installRoot };
}

async function loadPiSdk(): Promise<{ SettingsManager: SettingsManagerConstructor; DefaultPackageManager: new (...args: unknown[]) => PackageManagerType }> {
  const { cliPath, agentDir } = resolvePiInstallation();
  const indexPath = join(dirname(dirname(cliPath)), "index.js");
  const piModule = await import(pathToFileURL(indexPath).href);
  return { SettingsManager: piModule.SettingsManager, DefaultPackageManager: piModule.DefaultPackageManager };
}

function mapResources(resources: ResolvedResource[], kind: "extension" | "skill" | "prompt"): DiscoveredResource[] {
  return resources.filter((resource) => resource.enabled).map((resource) => ({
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

export async function discoverResources(cwd: string, agentDir: string): Promise<DiscoveredResources> {
  const { SettingsManager, DefaultPackageManager } = await loadPiSdk();
  const settingsManager = SettingsManager.create(cwd, agentDir);
  const packageManager = new DefaultPackageManager({ cwd, agentDir, settingsManager });
  const resolved = await packageManager.resolve();
  return {
    extensions: mapResources(resolved.extensions, "extension"),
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
