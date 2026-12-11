#!/usr/bin/env node
/**
 * pi-launch - Launch Pi with an explicit extension selection
 *
 * This CLI wraps the installed Pi coding agent and supports launching it
 * with an explicit selection of extensions, without modifying Pi core
 * or persistent configuration.
 */

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { spawn } from "node:child_process";
import type { SpawnOptions } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, watch, readdirSync } from "node:fs";
import { parseArgs } from "node:util";
import chalk from "chalk";
import { checkbox, confirm } from "@inquirer/prompts";

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));

// Types for Pi's SDK interfaces
interface SettingsManagerType {
  getExtensionPaths(): string[];
  getPackages(): string[];
}

interface SettingsManagerConstructor {
  new (...args: unknown[]): SettingsManagerType;
  create(cwd: string, agentDir?: string): SettingsManagerType;
}

interface PackageManagerType {
  resolve(): Promise<ResolvedPaths>;
  resolveExtensionSources(sources: string[]): Promise<ResolvedPaths>;
}

interface ResolvedResource {
  path: string;
  enabled: boolean;
  metadata: PathMetadata;
}

interface PathMetadata {
  source: string;
  scope: string;
  origin: "package" | "top-level";
  baseDir?: string;
  packageRoot?: string;
  changelogPath?: string;
}

interface ResolvedPaths {
  extensions: ResolvedResource[];
  skills: ResolvedResource[];
  prompts: ResolvedResource[];
  themes: ResolvedResource[];
  installFailures?: PackageInstallFailure[];
}

interface PackageInstallFailure {
  source: string;
  scope: string;
  message: string;
}

interface DiscoveredExtension {
  identifier: string;
  displayName: string;
  source: string;
  scope: string;
  path: string;
  enabled: boolean;
  origin: "package" | "top-level";
  baseDir?: string;
  packageRoot?: string;
}

interface LauncherOptions {
  list: boolean;
  extensions: string[];
  help: boolean;
  version: boolean;
  select: boolean;
  minimal: boolean;
  profile: string | undefined;
  profiles: boolean;
  "create-profile": string | undefined;
  "edit-profile": string | undefined;
  "delete-profile": string | undefined;
  protect: string | undefined;
  unprotect: string | undefined;
  passthrough: string[];
}

interface Profile {
  name: string;
  extensions: string[]; // extension paths
}

interface LauncherConfig {
  protectedExtensions: string[];
  theme: string;
  profiles: Record<string, Profile>;
}

// IPC communication types
interface RestartRequest {
  type: "restart";
  extensions: string[];
  profileName?: string;
  sessionId: string;
  sessionFile: string;
  sessionDir: string;
  cwd: string;
  passthroughArgs: string[];
}

/**
 * Resolve the Pi installation path using the same mechanism as the pi launcher.
 */
function resolvePiInstallation(): { cliPath: string; agentDir: string; installRoot: string } {
  const agentDir = resolve(process.env.USERPROFILE || process.env.HOME || ".", ".pi", "agent");
  const installRoot = join(agentDir, "install");
  const currentFile = join(installRoot, "current-version");

  if (!existsSync(currentFile)) {
    throw new Error(`Pi installation not found: ${currentFile} does not exist`);
  }

  const currentVersion = require("node:fs").readFileSync(currentFile, "utf8").trim();
  const releaseDir = join(installRoot, "releases", currentVersion);
  const packageDir = join(releaseDir, "node_modules", "@earendil-works", "pi-coding-agent");

  // Read the package.json to find the CLI entry point
  const packageJsonPath = join(packageDir, "package.json");
  if (!existsSync(packageJsonPath)) {
    throw new Error(`Pi package.json not found at ${packageJsonPath}`);
  }

  const packageJson = JSON.parse(require("node:fs").readFileSync(packageJsonPath, "utf8"));
  const binPath = typeof packageJson.bin === "string" ? packageJson.bin : packageJson.bin?.pi;
  if (!binPath) {
    throw new Error("Pi does not declare a 'pi' bin entry");
  }

  const cliPath = resolve(packageDir, binPath);
  if (!existsSync(cliPath)) {
    throw new Error(`Pi CLI not found at ${cliPath}`);
  }

  return { cliPath, agentDir, installRoot };
}

/**
 * Load Pi's SDK modules dynamically to access discovery APIs.
 */
async function loadPiSdk(): Promise<{ SettingsManager: SettingsManagerConstructor; DefaultPackageManager: new (...args: unknown[]) => PackageManagerType }> {
  const { cliPath, agentDir } = resolvePiInstallation();
  const piDistDir = dirname(dirname(cliPath));
  const indexPath = join(piDistDir, "index.js");

  // Import using file:// URL for ESM compatibility
  const { pathToFileURL } = await import("node:url");
  const piModule = await import(pathToFileURL(indexPath).href);

  return {
    SettingsManager: piModule.SettingsManager,
    DefaultPackageManager: piModule.DefaultPackageManager,
  };
}

/**
 * Discover all extensions using Pi's native resource discovery.
 */
async function discoverExtensions(cwd: string, agentDir: string): Promise<DiscoveredExtension[]> {
  const { SettingsManager, DefaultPackageManager } = await loadPiSdk();

  const settingsManager = SettingsManager.create(cwd, agentDir);
  const packageManager = new DefaultPackageManager({
    cwd,
    agentDir,
    settingsManager,
  });

  const resolved = await packageManager.resolve();

  // Filter only extensions and build a map by identifier
  const extensions: DiscoveredExtension[] = [];

  for (const ext of resolved.extensions) {
    if (!ext.enabled) continue;

    // Generate a stable identifier for the extension
    const identifier = generateExtensionIdentifier(ext);
    const displayName = generateDisplayName(ext);

    extensions.push({
      identifier,
      displayName,
      source: ext.metadata.source,
      scope: ext.metadata.scope,
      path: ext.path,
      enabled: ext.enabled,
      origin: ext.metadata.origin,
      baseDir: ext.metadata.baseDir,
      packageRoot: ext.metadata.packageRoot,
    });
  }

  return extensions;
}

/**
 * Generate a stable, human-readable identifier for an extension.
 * Priority: package name > directory name > file stem
 */
function generateExtensionIdentifier(ext: ResolvedResource): string {
  const { metadata } = ext;

  // For npm packages, use the package name
  if (metadata.origin === "package" && metadata.source.startsWith("npm:")) {
    return metadata.source.replace("npm:", "");
  }

  // For Git packages, use the repo name
  if (metadata.origin === "package" && metadata.source.startsWith("git:")) {
    const match = metadata.source.match(/([^/]+)(?:\.git)?$/);
    return match ? match[1]! : metadata.source;
  }

  // For top-level extensions in a subdirectory (e.g., extensions/foo/index.ts),
  // extract the directory name from the path
  if (metadata.origin === "top-level") {
    const pathParts = ext.path.split(/[\\/]/);
    const fileName = pathParts.pop() || "";
    if ((fileName === "index.ts" || fileName === "index.js") && pathParts.length > 0) {
      // The parent directory is the extension name
      return pathParts[pathParts.length - 1]!;
    }
    // Otherwise use the file stem
    return fileName.replace(/\.ts$/, "").replace(/\.js$/, "");
  }

  // For local packages (extensions/foo), use the directory name
  if (metadata.origin === "package" && metadata.baseDir) {
    const dirName = metadata.baseDir.split(/[\\/]/).pop();
    if (dirName) return dirName;
  }

  // Fallback: use the file stem
  const fileName = ext.path.split(/[\\/]/).pop() || "";
  return fileName.replace(/\.ts$/, "").replace(/\.js$/, "");
}

/**
 * Generate a display name for the extension.
 */
function generateDisplayName(ext: ResolvedResource): string {
  const { metadata } = ext;

  if (metadata.origin === "package" && metadata.packageRoot) {
    const pkgJsonPath = join(metadata.packageRoot, "package.json");
    if (existsSync(pkgJsonPath)) {
      try {
        const pkg = JSON.parse(require("node:fs").readFileSync(pkgJsonPath, "utf8"));
        if (pkg.name) return pkg.name;
        if (pkg.displayName) return pkg.displayName;
      } catch {
        // ignore
      }
    }
  }

  return generateExtensionIdentifier(ext);
}

/**
 * Load launcher configuration from config file.
 */
function getUserConfigPath(): string {
  const configRoot = process.env.APPDATA || join(homedir(), ".config");
  return join(configRoot, "pi-launch", "config.json");
}

function loadConfig(): LauncherConfig {
  const localConfigPath = resolve(__dirname, "..", "config.json");
  const userConfigPath = getUserConfigPath();
  const defaultConfigPath = resolve(__dirname, "..", "config.default.json");

  // Keep a repository-local config for development/backward compatibility;
  // otherwise use the per-user config so protection is global across repos.
  for (const path of [localConfigPath, userConfigPath, defaultConfigPath]) {
    if (existsSync(path)) {
      try {
        const content = readFileSync(path, "utf8");
        const config = JSON.parse(content);
        return {
          protectedExtensions: Array.isArray(config.protectedExtensions) ? config.protectedExtensions : [],
          theme: typeof config.theme === "string" ? config.theme : "default",
          profiles: config.profiles && typeof config.profiles === "object" ? config.profiles : {},
        };
      } catch {
        // Ignore parse errors, use defaults
      }
    }
  }

  return { protectedExtensions: [], theme: "default", profiles: {} };
}

/**
 * Save launcher configuration to config file.
 */
function saveConfig(config: LauncherConfig): void {
  const localConfigPath = resolve(__dirname, "..", "config.json");
  const configPath = existsSync(localConfigPath) ? localConfigPath : getUserConfigPath();
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify(config, null, 2));
}

/**
 * Parse command-line arguments.
 */
function parseCliArgs(argv: string[]): LauncherOptions {
  // node:util parseArgs does not support an optional string value. Rewrite bare
  // protection flags to a sentinel so they can open an interactive selector.
  const normalizedArgv = argv.map((arg, index) => {
    if ((arg === "--protect" || arg === "--unprotect") && (!argv[index + 1] || argv[index + 1]!.startsWith("-"))) {
      return `${arg}=__SELECT__`;
    }
    return arg;
  });
  const { values, positionals } = parseArgs({
    args: normalizedArgv,
    options: {
      list: { type: "boolean", short: "l" },
      extension: { type: "string", short: "e", multiple: true },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
      select: { type: "boolean", short: "s" },
      minimal: { type: "boolean", short: "m" },
      profile: { type: "string" },
      profiles: { type: "boolean" },
      "create-profile": { type: "string" },
      "edit-profile": { type: "string" },
      "delete-profile": { type: "string" },
      protect: { type: "string" },
      unprotect: { type: "string" },
      "no-extensions": { type: "boolean" }, // Not used by launcher, passed through
    },
    allowPositionals: true,
    strict: false, // Allow unknown options to be passed through
  });

  return {
    list: Boolean(values.list ?? false),
    extensions: (values.extension ?? []) as string[],
    help: Boolean(values.help ?? false),
    version: Boolean(values.version ?? false),
    select: Boolean(values.select ?? false),
    minimal: Boolean(values.minimal ?? false),
    profile: typeof values.profile === "string" ? values.profile : undefined,
    profiles: Boolean(values.profiles ?? false),
    "create-profile": typeof values["create-profile"] === "string" ? values["create-profile"] : undefined,
    "edit-profile": typeof values["edit-profile"] === "string" ? values["edit-profile"] : undefined,
    "delete-profile": typeof values["delete-profile"] === "string" ? values["delete-profile"] : undefined,
    protect: typeof values.protect === "string" ? values.protect : undefined,
    unprotect: typeof values.unprotect === "string" ? values.unprotect : undefined,
    passthrough: positionals as string[],
  };
}

/**
 * Show help message.
 */
function showHelp(): void {
  const heading = (text: string) => chalk.bold.cyan(text);
  const option = (text: string) => chalk.green(text);
  const value = (text: string) => chalk.yellow(text);
  const command = (text: string) => chalk.cyan(text);
  const comment = (text: string) => chalk.gray(text);

  console.log(`
${chalk.bold.magenta("pi-launch")} ${chalk.gray("—")} ${chalk.white("Launch Pi with an explicit extension selection")}

${heading("Usage")}
  ${command("pi-launch")} ${option("[options]")} ${chalk.gray("[--]")} ${value("[pi-args...]")}

${heading("Options")}
  ${option("-l, --list")}                  List discovered extensions and their sources
  ${option("-e, --extension")} ${value("<id>")}        Select an extension to load ${comment("(repeatable)")}
  ${option("-s, --select")}                Open interactive extension selection menu
  ${option("-m, --minimal")}               Launch with only protected extensions
      ${option("--profile")} ${value("<name>")}        Launch using a saved profile
      ${option("--profiles")}              List available profiles
      ${option("--create-profile")} ${value("<name>")} Create a new profile using interactive selector
      ${option("--edit-profile")} ${value("<name>")}   Edit an existing profile
      ${option("--delete-profile")} ${value("<name>")} Delete a profile after confirmation
      ${option("--protect")} ${value("[id]")}          Protect an extension ${comment("(selector when omitted)")}
      ${option("--unprotect")} ${value("[id]")}        Remove protection ${comment("(selector when omitted)")}
  ${option("-h, --help")}                  Show this help
  ${option("-v, --version")}               Show version

${heading("Behavior")}
  ${option("--extension")} launches Pi with ${option("--no-extensions")} and only the explicitly
  selected extensions. Protected extensions are always included.

  ${option("--profile")} loads a saved profile. ${option("--select")} opens the interactive selector.
  With no explicit selection or profile, the selector opens automatically.

  ${option("--minimal")} loads only protected extensions. Remaining arguments are
  forwarded to Pi, including ${option("--continue")}, ${option("--resume")}, and ${option("--session")}.

  Inside a launcher-managed Pi session, use ${chalk.bold.magenta("/extensions")} to change
  active extensions and resume the same conversation after a controlled restart.

${heading("Examples")}
  ${command("pi-launch --list")}                           ${comment("# Show available extensions")}
  ${command("pi-launch -e plan-mode -e todo")}             ${comment("# Explicit extension selection")}
  ${command("pi-launch -e npm:pi-subagents --continue")}   ${comment("# Resume with pi-subagents")}
  ${command("pi-launch --select")}                         ${comment("# Interactive selection")}
  ${command("pi-launch --minimal")}                        ${comment("# Protected extensions only")}
  ${command("pi-launch --profile my-profile")}             ${comment("# Launch a saved profile")}
  ${command("pi-launch --create-profile work")}            ${comment("# Create a profile")}
  ${command('pi-launch "analyze this code"')}              ${comment("# Select extensions, then run")}

${heading("Environment")}
  ${option("PI_LAUNCH_DEBUG")}=${value("1")}    Enable debug output
`);
}

/**
 * Show version.
 */
function showVersion(): void {
  console.log("pi-launch 0.4.0");
}

/**
 * Resolve extension identifiers to actual file paths.
 */
async function resolveExtensionPaths(
  identifiers: string[],
  discovered: DiscoveredExtension[],
  cwd: string,
  agentDir: string,
): Promise<string[]> {
  const resolved: string[] = [];
  const errors: string[] = [];

  for (const identifier of identifiers) {
    // Try exact match first
    let matches = discovered.filter((ext) =>
      ext.identifier === identifier ||
      ext.displayName === identifier ||
      ext.path === identifier ||
      ext.source === identifier,
    );

    if (matches.length === 0) {
      // Try prefix match
      matches = discovered.filter((ext) =>
        ext.identifier.startsWith(identifier) ||
        ext.displayName.startsWith(identifier) ||
        ext.source.startsWith(identifier),
      );
    }

    if (matches.length === 0) {
      errors.push(`Extension not found: "${identifier}"`);
      continue;
    }

    if (matches.length > 1) {
      const names = matches.map((m) => `${m.identifier} (${m.source})`).join(", ");
      errors.push(`Ambiguous extension "${identifier}": matches ${names}`);
      continue;
    }

    const ext = matches[0]!;
    // Resolve to absolute path
    const absolutePath = resolve(cwd, ext.path);
    resolved.push(absolutePath);

    if (process.env.PI_LAUNCH_DEBUG) {
      console.error(`[pi-launch] Resolved "${identifier}" -> ${absolutePath}`);
    }
  }

  if (errors.length > 0) {
    throw new Error(errors.join("\n"));
  }

  return resolved;
}

/**
 * Validate that all extension paths in a profile exist in discovered extensions.
 */
function validateProfileExtensions(
  profilePaths: string[],
  discovered: DiscoveredExtension[],
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  for (const path of profilePaths) {
    if (!discovered.some((ext) => ext.path === path)) {
      errors.push(`Extension path not found in discovered extensions: ${path}`);
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Select an extension for protection management.
 */
async function selectProtectedExtensions(
  config: LauncherConfig,
  discovered: DiscoveredExtension[],
): Promise<string[] | undefined> {
  const protectedSet = new Set(config.protectedExtensions);
  const candidates = [...discovered].sort((a, b) => a.identifier.localeCompare(b.identifier));

  try {
    return await checkbox({
      message: "Select extensions to keep protected:",
      choices: candidates.map((ext) => ({
        name: `${ext.identifier} ${chalk.gray(`[${ext.source}]`)}`,
        value: ext.identifier,
        checked: protectedSet.has(ext.identifier),
      })),
      pageSize: 20,
    });
  } catch {
    console.log(chalk.yellow("Selection cancelled."));
    return undefined;
  }
}

/**
 * Add or remove an extension from the protected set.
 */
function updateProtectedExtensions(
  identifiers: string[],
  protect: boolean,
  config: LauncherConfig,
  discovered: DiscoveredExtension[],
): void {
  const available = new Set(discovered.map((ext) => ext.identifier));
  const invalid = identifiers.filter((identifier) => !available.has(identifier));
  if (invalid.length > 0) {
    console.error(chalk.red(`Extension not found: ${invalid.join(", ")}`));
    console.error(chalk.gray(`Available: ${[...available].join(", ")}`));
    process.exit(1);
  }

  const protectedSet = new Set(config.protectedExtensions);
  for (const identifier of identifiers) {
    if (protect) protectedSet.add(identifier);
    else protectedSet.delete(identifier);
  }
  config.protectedExtensions = [...protectedSet].sort();
  saveConfig(config);

  const status = protect ? chalk.cyan.bold("protected") : chalk.yellow("unprotected");
  console.log(`${identifiers.length} extension(s) ${status}.`);
}

function replaceProtectedExtensions(
  identifiers: string[],
  config: LauncherConfig,
  discovered: DiscoveredExtension[],
): void {
  const available = new Set(discovered.map((ext) => ext.identifier));
  const invalid = identifiers.filter((identifier) => !available.has(identifier));
  if (invalid.length > 0) {
    console.error(chalk.red(`Extension not found: ${invalid.join(", ")}`));
    process.exit(1);
  }
  config.protectedExtensions = [...new Set(identifiers)].sort();
  saveConfig(config);
  console.log(`${config.protectedExtensions.length} extension(s) ${chalk.cyan.bold("protected")}.`);
}

/**
 * List all profiles.
 */
function listProfiles(config: LauncherConfig, discovered: DiscoveredExtension[]): void {
  console.log(chalk.bold("Saved Profiles:") + "\n");
  
  if (Object.keys(config.profiles).length === 0) {
    console.log(chalk.gray("  (none)"));
    console.log("\n" + chalk.cyan("Create a profile with:") + " " + chalk.bold("pi-launch --create-profile <name>"));
    return;
  }

  for (const [name, profile] of Object.entries(config.profiles)) {
    console.log(chalk.cyan("  ▶ ") + chalk.bold(name));
    for (const extPath of profile.extensions) {
      const ext = discovered.find((e) => e.path === extPath);
      if (ext) {
        const isProtected = config.protectedExtensions.includes(ext.identifier);
        const protectedMark = isProtected ? chalk.cyan(" ●") : "";
        const identColor = isProtected ? chalk.cyan : chalk.white;
        console.log("    " + identColor(ext.identifier) + protectedMark + chalk.gray("  →  ") + chalk.dim(ext.path));
      } else {
        console.log(chalk.red("    [MISSING]") + chalk.gray("  →  ") + chalk.dim(extPath));
      }
    }
    console.log();
  }
}

/**
 * Create a new profile.
 */
async function createProfile(
  name: string,
  config: LauncherConfig,
  discovered: DiscoveredExtension[],
): Promise<void> {
  if (config.profiles[name]) {
    console.error(chalk.red(`Profile "${name}" already exists.`));
    process.exit(1);
  }

  console.log(chalk.bold(`\nCreating profile "${name}"`));
  console.log(chalk.gray("Select extensions for this profile (protected extensions will be added automatically)\n"));

  const selectedPaths = await runInteractiveSelection(discovered, config);
  
  // Filter out protected extensions from the profile (they're added automatically at launch)
  const protectedPaths = config.protectedExtensions
    .map((id) => discovered.find((ext) => ext.identifier === id)?.path)
    .filter((p): p is string => !!p);
  
  const profileExtensions = selectedPaths.filter((p) => !protectedPaths.includes(p));
  
  config.profiles[name] = {
    name,
    extensions: profileExtensions,
  };
  
  saveConfig(config);
  console.log(chalk.green(`\nProfile "${name}" created with ${profileExtensions.length} extension(s).`));
  console.log(chalk.gray("Protected extensions will be included automatically at launch."));
}

/**
 * Edit an existing profile.
 */
async function editProfile(
  name: string,
  config: LauncherConfig,
  discovered: DiscoveredExtension[],
): Promise<void> {
  const profile = config.profiles[name];
  if (!profile) {
    console.error(chalk.red(`Profile "${name}" not found.`));
    process.exit(1);
  }

  console.log(chalk.bold(`\nEditing profile "${name}"`));
  console.log(chalk.gray("Current extensions:"));
  for (const extPath of profile.extensions) {
    const ext = discovered.find((e) => e.path === extPath);
    if (ext) {
      console.log("  " + chalk.white(ext.identifier) + chalk.gray("  →  ") + chalk.dim(ext.path));
    } else {
      console.log(chalk.red("  [MISSING]") + chalk.gray("  →  ") + chalk.dim(extPath));
    }
  }
  console.log();

  const selectedPaths = await runInteractiveSelection(discovered, config);
  
  // Filter out protected extensions from the profile
  const protectedPaths = config.protectedExtensions
    .map((id) => discovered.find((ext) => ext.identifier === id)?.path)
    .filter((p): p is string => !!p);
  
  const profileExtensions = selectedPaths.filter((p) => !protectedPaths.includes(p));
  
  profile.extensions = profileExtensions;
  saveConfig(config);
  console.log(chalk.green(`\nProfile "${name}" updated with ${profileExtensions.length} extension(s).`));
}

/**
 * Delete a profile.
 */
async function deleteProfile(
  name: string,
  config: LauncherConfig,
): Promise<void> {
  if (!config.profiles[name]) {
    console.error(chalk.red(`Profile "${name}" not found.`));
    process.exit(1);
  }

  const confirmDelete = await confirm({
    message: `Delete profile "${name}"?`, 
    default: false,
  });

  if (!confirmDelete) {
    console.log(chalk.yellow("Deletion cancelled."));
    process.exit(0);
  }

  delete config.profiles[name];
  saveConfig(config);
  console.log(chalk.green(`Profile "${name}" deleted.`));
}

/**
 * Get extension paths from a profile, including protected extensions.
 */
function getProfileExtensions(
  profileName: string,
  config: LauncherConfig,
  discovered: DiscoveredExtension[],
): string[] {
  const profile = config.profiles[profileName];
  if (!profile) {
    console.error(chalk.red(`Profile "${profileName}" not found.`));
    process.exit(1);
  }

  // Validate profile extensions exist
  const validation = validateProfileExtensions(profile.extensions, discovered);
  if (!validation.valid) {
    console.error(chalk.red(`Profile "${profileName}" has invalid extensions:`));
    for (const err of validation.errors) {
      console.error(chalk.red("  ") + err);
    }
    process.exit(1);
  }

  // Get protected extension paths
  const protectedPaths = config.protectedExtensions
    .map((id) => discovered.find((ext) => ext.identifier === id)?.path)
    .filter((p): p is string => !!p);

  // Combine profile extensions with protected (deduplicate)
  return [...new Set([...profile.extensions, ...protectedPaths])];
}

/**
 * Run interactive extension selection.
 */
async function runInteractiveSelection(
  discovered: DiscoveredExtension[],
  config: LauncherConfig,
): Promise<string[]> {
  // Build choices for checkbox prompt
  // Use the path as value to avoid ambiguity when multiple extensions share an identifier
  const choices = discovered.map((ext) => {
    const isProtected = config.protectedExtensions.includes(ext.identifier);
    const sourceLabel = ext.origin === "package" ? chalk.gray(`[${ext.source}]`) : chalk.gray("[local]");
    return {
      name: `${ext.identifier} ${sourceLabel}`,
      value: ext.path, // Use path as value to uniquely identify each extension
      checked: ext.enabled || isProtected,
      disabled: isProtected ? "protected" : false,
    };
  });

  // Sort: protected first, then by source, then alphabetically
  choices.sort((a, b) => {
    const aProtected = a.disabled === "protected";
    const bProtected = b.disabled === "protected";
    if (aProtected && !bProtected) return -1;
    if (!aProtected && bProtected) return 1;
    return a.name.localeCompare(b.name);
  });

  console.log(chalk.bold("\nExtension Selection"));
  console.log(chalk.gray("Use \u2191/\u2193 to navigate, Space to toggle, Enter to confirm, Ctrl+C to cancel\n"));

  try {
    const selectedPaths = await checkbox({
      message: "Select extensions to load:",
      choices,
      pageSize: 20,
    });

    // Protected extensions are always included - get their paths
    const protectedPaths = config.protectedExtensions
      .map((id) => discovered.find((ext) => ext.identifier === id)?.path)
      .filter((p): p is string => !!p);

    // Combine user selection with protected (deduplicate by path)
    const allSelectedPaths = [...new Set([...selectedPaths, ...protectedPaths])];

    return allSelectedPaths;
  } catch (error) {
    // User cancelled (Ctrl+C)
    console.log(chalk.yellow("\nSelection cancelled."));
    process.exit(0);
  }
}

/**
 * Build Pi arguments from selected extension paths.
 */
function buildPiArgs(extensionPaths: string[], passthrough: string[]): string[] {
  const piArgs = ["--no-extensions"];
  for (const extPath of extensionPaths) {
    piArgs.push("-e", extPath);
  }
  piArgs.push("--", ...passthrough);
  return piArgs;
}

/**
 * Create IPC directory and write initial configuration.
 */
function setupIpcDirectory(
  ipcDir: string,
  config: LauncherConfig,
  discovered: DiscoveredExtension[],
  selectedPaths: string[],
  passthroughArgs: string[],
): void {
  mkdirSync(ipcDir, { recursive: true });
  
  // Write config for the companion extension
  const companionConfig = {
    protectedExtensions: config.protectedExtensions,
    profiles: config.profiles,
  };
  writeFileSync(join(ipcDir, "config.json"), JSON.stringify(companionConfig, null, 2));
  
  // Write active extensions
  writeFileSync(join(ipcDir, "active-extensions.json"), JSON.stringify(selectedPaths, null, 2));
  
  // Write all discovered extensions for the selector
  const allExtensions = discovered.map((ext) => ({
    identifier: ext.identifier,
    path: ext.path,
    source: ext.source,
  }));
  writeFileSync(join(ipcDir, "all-extensions.json"), JSON.stringify(allExtensions, null, 2));
  
  // Write passthrough args
  writeFileSync(join(ipcDir, "passthrough-args.json"), JSON.stringify(passthroughArgs, null, 2));
}

/**
 * Wait for Pi to flush its append-only session file during shutdown.
 */
async function ensureSessionFile(sessionFile: string, sessionId: string, cwd: string, timeoutMs = 3000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  const dir = dirname(sessionFile);
  while (Date.now() < deadline) {
    if (existsSync(sessionFile)) return sessionFile;
    // A shutdown can finalize the file after changing its timestamp/path. Look
    // for the same session id in the reported session directory as a fallback.
    try {
      const match = readdirSync(dir).find((name) => name.includes(sessionId));
      if (match) return join(dir, match);
    } catch { /* directory may not exist yet */ }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }

  // Pi intentionally does not create a session file until a user or assistant
  // message exists. A slash command can therefore request a restart from a
  // valid but still in-memory session. Materialize its header so --session can
  // resume the same session id instead of treating the path as missing.
  mkdirSync(dir, { recursive: true });
  const header = {
    type: "session",
    version: 3,
    id: sessionId,
    timestamp: new Date().toISOString(),
    cwd,
  };
  try {
    writeFileSync(sessionFile, `${JSON.stringify(header)}\n`, { flag: "wx" });
  } catch (error) {
    if (!existsSync(sessionFile)) throw error;
  }
  return sessionFile;
}

/**
 * Watch for restart requests from the companion extension.
 */
function watchForRestartRequest(
  ipcDir: string,
  onRestart: (request: RestartRequest) => void,
): () => void {
  const requestPath = join(ipcDir, "restart-request.json");
  
  // Use fs.watch to detect file creation
  const watcher = watch(ipcDir, { persistent: true }, (eventType, filename) => {
    if (eventType === "rename" && filename === "restart-request.json") {
      // File was created
      setTimeout(() => {
        if (existsSync(requestPath)) {
          try {
            const content = readFileSync(requestPath, "utf8");
            const request = JSON.parse(content) as RestartRequest;
            if (request.type === "restart") {
              onRestart(request);
            }
          } catch (error) {
            console.error(chalk.red(`Failed to parse restart request: ${error}`));
          }
        }
      }, 50); // Small delay to allow write to complete
    }
  });
  
  return () => watcher.close();
}

/**
 * Launch Pi as a child process and manage its lifecycle.
 */
async function launchPiManaged(
  cliPath: string,
  args: string[],
  ipcDir: string,
  config: LauncherConfig,
  discovered: DiscoveredExtension[],
  initialSelectedPaths: string[],
  initialPassthrough: string[],
  initialProfileName?: string,
): Promise<number> {
  // Set up the companion extension path
  const companionExtPath = resolve(__dirname, "..", "extensions", "pi-launch-companion", "index.ts");
  
  // Build Pi arguments with the companion extension always included
  const allExtensionPaths = [...new Set([...initialSelectedPaths, companionExtPath])];
  const piArgs = buildPiArgs(allExtensionPaths, initialPassthrough);
  
  // Set up IPC directory
  setupIpcDirectory(ipcDir, config, discovered, initialSelectedPaths, initialPassthrough);
  writeFileSync(join(ipcDir, "launch-selection.json"), JSON.stringify({
    profileName: initialProfileName,
    extensions: initialSelectedPaths,
  }, null, 2));
  
  // Environment for the child process
  const childEnv = {
    ...process.env,
    PI_LAUNCH_IPC_DIR: ipcDir,
    // Ensure the managed install root is preserved
  };
  
  console.log(chalk.green("Starting Pi with pi-launch-companion extension..."));
  if (process.env.PI_LAUNCH_DEBUG) {
    console.error(`[pi-launch] Launching Pi with: ${[cliPath, ...piArgs].join(" ")}`);
  }
  
  // This will hold the current child process
  let currentChild: ReturnType<typeof spawn> | null = null;
  let currentSelectedPaths = initialSelectedPaths;
  let currentPassthrough = initialPassthrough;
  let exitCode: number | null = null;
  let shutdownRequested = false;
  let restartInProgress = false;
  let completeManaged: ((code: number) => void) | null = null;
  
  const launchPiChild = (extensions: string[], passthrough: string[], sessionFile?: string, isRestartChild = false): Promise<number> => {
    const childExtensions = [...new Set([...extensions, companionExtPath])];
    return new Promise((resolve, reject) => {
      const childArgs = buildPiArgs(childExtensions, passthrough);
      if (sessionFile) {
        // Add --session before the option terminator so Pi parses it as a CLI
        // option rather than as prompt text.
        childArgs.splice(childArgs.indexOf("--"), 0, "--session", sessionFile);
      }
      
      if (process.env.PI_LAUNCH_DEBUG) {
        console.error(`[pi-launch] Launching Pi with: ${[cliPath, ...childArgs].join(" ")}`);
      }
      
      currentChild = spawn(process.execPath, [cliPath, ...childArgs], {
        stdio: "inherit",
        env: childEnv,
      } as SpawnOptions);
      
      currentChild.on("exit", (code) => {
        exitCode = code ?? 0;
        currentChild = null;
        const requestPending = existsSync(join(ipcDir, "restart-request.json"));
        if ((!restartInProgress && !requestPending) || isRestartChild) resolve(exitCode);
      });
      
      currentChild.on("error", (err) => {
        currentChild = null;
        reject(err);
      });
    });
  };
  
  // Initial launch
  const managedPromise = new Promise<number>((resolve) => { completeManaged = resolve; });
  launchPiChild(currentSelectedPaths, currentPassthrough).then((code) => {
    if (!restartInProgress) completeManaged?.(code);
  }).catch(() => completeManaged?.(1));
  
  // Watch for restart requests
  const stopWatching = watchForRestartRequest(ipcDir, async (request: RestartRequest) => {
    console.log(chalk.cyan("\nRestart requested by companion extension..."));
    console.log(chalk.gray(`  Profile: ${request.profileName || "none"}`));
    console.log(chalk.gray(`  Extensions: ${request.extensions.length}`));
    console.log(chalk.gray(`  Session: ${request.sessionId}`));
    
    // Validate all extensions exist
    const missingExts = request.extensions.filter((p) => !existsSync(p));
    if (missingExts.length > 0) {
      console.error(chalk.red(`Some extensions not found: ${missingExts.join(", ")}`));
      return;
    }
    
    // Enforce protected extensions even if a request is malformed.
    const protectedPaths = config.protectedExtensions
      .map((id) => discovered.find((ext) => ext.identifier === id)?.path)
      .filter((p): p is string => !!p);
    request.extensions = [...new Set([...request.extensions, ...protectedPaths])];

    // Update current state
    currentSelectedPaths = request.extensions;
    currentPassthrough = request.passthroughArgs;
    
    // Update active extensions in IPC
    writeFileSync(join(ipcDir, "active-extensions.json"), JSON.stringify(currentSelectedPaths, null, 2));
    writeFileSync(join(ipcDir, "launch-selection.json"), JSON.stringify({
      profileName: request.profileName,
      extensions: currentSelectedPaths,
    }, null, 2));
    
    // Gracefully shut down the current Pi process
    shutdownRequested = true;
    restartInProgress = true;
    if (currentChild) {
      const child = currentChild;
      console.log(chalk.yellow("Waiting for Pi to finish its graceful shutdown..."));
      // ctx.shutdown() has already been called by the companion. Do not send
      // SIGTERM immediately: it can interrupt session-file flushing.
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          resolve();
        };
        const timeout = setTimeout(() => {
          if (child.exitCode === null) {
            console.log(chalk.yellow("Pi did not exit gracefully; sending SIGTERM..."));
            child.kill("SIGTERM");
            setTimeout(() => {
              if (child.exitCode === null) {
                console.log(chalk.red("Force killing Pi process..."));
                child.kill("SIGKILL");
              }
              finish();
            }, 2000);
          } else finish();
        }, 5000);
        child.once("exit", finish);
        if (child.exitCode !== null) finish();
      });
    }
    
    // Pi writes the final session entry while shutting down. Wait until the
    // exact session file is durable before attempting the resumed launch.
    const sessionFile = await ensureSessionFile(request.sessionFile, request.sessionId, request.cwd);

    // Small delay to ensure clean shutdown
    await new Promise(resolve => setTimeout(resolve, 200));
    
    // Re-launch with new extensions, resuming the exact session
    console.log(chalk.green("Re-launching Pi with updated extensions..."));
    try {
      const newExitCode = await launchPiChild(currentSelectedPaths, currentPassthrough, sessionFile, true);
      exitCode = newExitCode;
      stopWatching();
      completeManaged?.(newExitCode);
    } catch (error) {
      console.error(chalk.red(`Failed to re-launch Pi: ${error}`));
      exitCode = 1;
      stopWatching();
      completeManaged?.(1);
    }
  });
  
  // Wait for initial launch to complete (or a controlled restart)
  try {
    const code = await managedPromise;
    stopWatching();
    return code;
  } catch (error) {
    stopWatching();
    throw error;
  }
}

/**
 * Format an argument so the relaunch command works in common shells.
 */
function formatRelaunchArg(arg: string): string {
  if (/^[A-Za-z0-9_./:=+@%,-]+$/.test(arg)) return arg;
  return `"${arg.replace(/([\\"])/g, "\\$1")}"`;
}

function printRelaunchCommand(argv: string[], ipcDir?: string): void {
  let sessionId: string | undefined;
  let selection: { profileName?: string; extensions?: string[] } = {};
  if (ipcDir) {
    try {
      const info = JSON.parse(readFileSync(join(ipcDir, "session-info.json"), "utf8")) as { sessionId?: string };
      sessionId = info.sessionId;
    } catch { /* session metadata may not exist for an empty session */ }
    try {
      selection = JSON.parse(readFileSync(join(ipcDir, "launch-selection.json"), "utf8")) as typeof selection;
    } catch { /* selection metadata may not exist */ }
  }

  const relaunchArgs: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--continue" || arg === "-c" || arg === "--resume" || arg === "-r") continue;
    if (arg === "--session" || arg === "--session-id") { index += 1; continue; }
    if (arg === "--profile" || arg === "--extension" || arg === "-e") { index += 1; continue; }
    if (arg === "--select" || arg === "-s" || arg === "--minimal") continue;
    relaunchArgs.push(arg);
  }
  if (selection.profileName) {
    relaunchArgs.push("--profile", selection.profileName);
  } else if (selection.extensions?.length) {
    for (const extension of selection.extensions) relaunchArgs.push("-e", extension);
  }
  if (sessionId) relaunchArgs.push("--session-id", sessionId);

  const command = ["pi-launch", ...relaunchArgs].map(formatRelaunchArg).join(" ");
  console.log(`\n${chalk.gray("Pi session closed.")}`);
  console.log(sessionId ? `${chalk.cyan("Resume this session with:")} ${chalk.bold(command)}` : `${chalk.cyan("Launch again with:")} ${chalk.bold(command)}`);
  console.log();
}

/**
 * Main entry point.
 */
async function main(): Promise<void> {
  const cwd = process.cwd();
  const { cliPath, agentDir } = resolvePiInstallation();

  const options = parseCliArgs(process.argv.slice(2));
  const config = loadConfig();

  if (options.help) {
    showHelp();
    process.exit(0);
  }

  if (options.version) {
    showVersion();
    process.exit(0);
  }

  // Discover extensions using Pi's native mechanisms
  const discovered = await discoverExtensions(cwd, agentDir);

  // Protection management commands do not launch Pi. Handle these before
  // fail-closed validation so --unprotect can repair a stale configuration.
  if (options.protect) {
    if (options.protect === "__SELECT__") {
      const identifiers = await selectProtectedExtensions(config, discovered);
      if (identifiers) replaceProtectedExtensions(identifiers, config, discovered);
    } else {
      updateProtectedExtensions([options.protect], true, config, discovered);
    }
    process.exit(0);
  }
  if (options.unprotect) {
    if (options.unprotect === "__SELECT__") {
      const identifiers = await selectProtectedExtensions(config, discovered);
      if (identifiers) replaceProtectedExtensions(identifiers, config, discovered);
    } else {
      updateProtectedExtensions([options.unprotect], false, config, discovered);
    }
    process.exit(0);
  }

  // Validate protected extensions exist in discovered list (fail closed)
  for (const protectedId of config.protectedExtensions) {
    if (!discovered.some((ext) => ext.identifier === protectedId)) {
      console.error(chalk.red(`pi-launch: Protected extension not found: "${protectedId}"`));
      console.error(chalk.red("Available extensions: " + discovered.map((e) => e.identifier).join(", ")));
      process.exit(1);
    }
  }

  // Handle profile management commands (don't launch Pi)
  if (options.profiles) {
    listProfiles(config, discovered);
    process.exit(0);
  }

  if (options["create-profile"]) {
    await createProfile(options["create-profile"]!, config, discovered);
    process.exit(0);
  }

  if (options["edit-profile"]) {
    await editProfile(options["edit-profile"]!, config, discovered);
    process.exit(0);
  }

  if (options["delete-profile"]) {
    await deleteProfile(options["delete-profile"]!, config);
    process.exit(0);
  }

  if (options.list) {
    // Display discovered extensions
    console.log(chalk.bold("Discovered extensions:") + "\n");
    if (discovered.length === 0) {
      console.log(chalk.gray("  (none)"));
    } else {
      // Group by source for readability
      const bySource = new Map<string, DiscoveredExtension[]>();
      for (const ext of discovered) {
        const key = `${ext.scope}:${ext.source}`;
        if (!bySource.has(key)) bySource.set(key, []);
        bySource.get(key)!.push(ext);
      }

      for (const [key, exts] of bySource) {
        const [scope, source] = key.split(":");
        console.log(chalk.blue("  [") + chalk.bold(scope) + chalk.blue("]") + " " + chalk.magenta(source));
        for (const ext of exts) {
          const isProtected = config.protectedExtensions.includes(ext.identifier);
          const protectedMark = isProtected ? chalk.cyan(" ●") : "";
          const identColor = isProtected ? chalk.cyan : chalk.white;
          console.log("    " + identColor(ext.identifier) + protectedMark + chalk.gray("  →  ") + chalk.dim(ext.path));
        }
        console.log();
      }
    }
    console.log(chalk.green("Total:") + " " + chalk.bold(discovered.length.toString()) + " " + chalk.gray("extension(s)"));
    if (config.protectedExtensions.length > 0) {
      console.log(chalk.cyan("Protected:") + " " + config.protectedExtensions.map((p) => chalk.bold.cyan(p)).join(chalk.gray(", ")));
    }
    process.exit(0);
  }

  let selectedPaths: string[];

  if (options.minimal) {
    // Minimal mode: only protected extensions
    selectedPaths = config.protectedExtensions
      .map((id) => discovered.find((ext) => ext.identifier === id)?.path)
      .filter((p): p is string => !!p);
    if (selectedPaths.length === 0) {
      console.log(chalk.yellow("No protected extensions configured or found."));
    } else {
      console.log(chalk.green(`Minimal mode: loading ${selectedPaths.length} protected extension(s)`));
    }
  } else if (options.profile) {
    // Launch with profile
    selectedPaths = getProfileExtensions(options.profile, config, discovered);
    console.log(chalk.green(`Launching with profile "${options.profile}" (${selectedPaths.length} extensions)`));
  } else if (options.select || (options.extensions.length === 0 && !options.minimal && !options.profile)) {
    // Interactive selection mode (default when no explicit selection/profile)
    selectedPaths = await runInteractiveSelection(discovered, config);
    if (selectedPaths.length === 0 && config.protectedExtensions.length === 0) {
      console.log(chalk.yellow("No extensions selected. Use --minimal or configure protected extensions."));
      process.exit(0);
    }
  } else if (options.extensions.length > 0) {
    // Explicit extension selection from command line
    const selectedIdentifiers = options.extensions;
    // Always include protected extensions
    for (const protectedId of config.protectedExtensions) {
      if (discovered.some((ext) => ext.identifier === protectedId) && !selectedIdentifiers.includes(protectedId)) {
        selectedIdentifiers.push(protectedId);
      }
    }
    // Resolve to paths
    selectedPaths = await resolveExtensionPaths(selectedIdentifiers, discovered, cwd, agentDir);
  } else {
    // No explicit extensions, no interactive mode, no minimal - normal passthrough
    // For backwards compatibility, but with companion extension this shouldn't happen
    // unless user explicitly bypasses it
    const piArgs = buildPiArgs([], options.passthrough);
    const result = spawn(process.execPath, [cliPath, ...piArgs], {
      stdio: "inherit",
      env: { ...process.env },
    });
    
    result.on("exit", (code) => process.exit(code ?? 0));
    result.on("error", (err) => {
      console.error(chalk.red(`Failed to launch Pi: ${err}`));
      process.exit(1);
    });
    return;
  }

  // Create a unique IPC directory for this launcher session
  const ipcDir = join(require("node:os").tmpdir(), `pi-launch-ipc-${process.pid}-${Date.now()}`);
  
  try {
    const exitCode = await launchPiManaged(
      cliPath,
      options.passthrough,
      ipcDir,
      config,
      discovered,
      selectedPaths,
      options.passthrough,
      options.profile,
    );
    printRelaunchCommand(process.argv.slice(2), ipcDir);
    process.exit(exitCode);
  } finally {
    // Clean up IPC directory
    try {
      rmSync(ipcDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
}

main().catch((err) => {
  console.error(chalk.red(`pi-launch: ${err.message}`));
  if (process.env.PI_LAUNCH_DEBUG && err.stack) {
    console.error(err.stack);
  }
  process.exit(1);
});