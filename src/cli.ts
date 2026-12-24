#!/usr/bin/env node
/**
 * pi-launch - Launch Pi with an explicit extension selection
 *
 * This CLI wraps the installed Pi coding agent and supports launching it
 * with an explicit selection of extensions, without modifying Pi core
 * or persistent configuration.
 */

import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { constants as osConstants, tmpdir } from "node:os";
import { spawn } from "node:child_process";
import type { SpawnOptions } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, watch, readdirSync } from "node:fs";
import { parseArgs } from "node:util";
import chalk from "chalk";
import { checkbox, confirm, input, select } from "@inquirer/prompts";
import { getUserConfigPath, loadConfig, loadConfigWithSource, saveConfig } from "./config.js";
import { showHelp, showVersion } from "./help.js";
import {
  dashboardPiArgs,
  defaultDashboardOptions,
  PI_VALUE_OPTIONS,
  readDashboardLocks,
  SESSION_MODES,
  type DashboardLocks,
  type DashboardOptions,
} from "./launch-options.js";
import { discoverResources, resolveAgentDirectory, resolvePiInstallation } from "./discovery.js";
import { hideResourcesFromDeselectedPackages } from "./resource-filter.js";
import { profileReferences, resolveProfileReferences } from "./profile-resources.js";
import { checkForPiUpdate } from "./update-check.js";
import type {
  CustomSessionSelection,
  DiscoveredExtension,
  DiscoveredResource,
  DiscoveredResources,
  LauncherConfig,
  LauncherOptions,
  Profile,
  RestartRequest,
  ResourceSelection,
} from "./types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const TUI_FLAGS = new Set(["--tui", "--TUI"]);

/**
 * Parse command-line arguments.
 *
 * Known pi-launch options are parsed; everything else (including Pi-native
 * options like --provider, --model, --session, etc.) is returned as
 * nativeArgs to be forwarded to Pi. An explicit `--` terminator forces all
 * subsequent arguments into passthrough (prompt text).
 */
function parseCliArgs(argv: string[]): LauncherOptions & { nativeArgs: string[] } {
  // Known pi-launch options that consume a value
  const valueOptions = new Set([
    "-e", "--extension",
    "--profile",
    "--protect",
    "--unprotect",
    "--create-profile",
    "--edit-profile",
    "--delete-profile",
  ]);
  // Known pi-launch boolean flags
  const flagOptions = new Set([
    "-l", "--list",
    "-h", "--help",
    "-v", "--version",
    "-s", "--select",
    "-m", "--minimal",
    "--profiles",
    "--no-extensions",
  ]);
  const allKnownOptions = new Set([...valueOptions, ...flagOptions]);

  // Split at explicit `--` terminator
  const passthroughSeparator = argv.indexOf("--");
  const preTerminator = passthroughSeparator >= 0 ? argv.slice(0, passthroughSeparator) : argv;
  const explicitPassthrough = passthroughSeparator >= 0 ? argv.slice(passthroughSeparator + 1) : [];

  // Parse known pi-launch options from pre-terminator args
  const extensions: string[] = [];
  let profile: string | undefined;
  let protect: string | undefined;
  let unprotect: string | undefined;
  let sessionId: string | undefined;
  let createProfile: string | undefined;
  let editProfile: string | undefined;
  let deleteProfile: string | undefined;
  const flags = {
    list: false,
    help: false,
    version: false,
    select: false,
    tui: false,
    minimal: false,
    profiles: false,
  };
  const nativeArgs: string[] = [];

  for (let i = 0; i < preTerminator.length; i++) {
    const arg = preTerminator[i]!;
    if (arg === "--mcp-disabled" || arg.startsWith("--mcp-disabled=")) {
      throw new Error("--mcp-disabled is no longer supported. Use Pi's normal MCP settings or pass --no-mcp to disable MCP for this run.");
    }

    // Handle bare --protect/--unprotect sentinel
    if ((arg === "--protect" || arg === "--unprotect") && (i + 1 >= preTerminator.length || preTerminator[i + 1]!.startsWith("-"))) {
      if (arg === "--protect") protect = "__SELECT__";
      else unprotect = "__SELECT__";
      continue;
    }

    if (valueOptions.has(arg)) {
      const value = preTerminator[i + 1];
      if (value === undefined || value.startsWith("-")) {
        console.error(chalk.red(`pi-launch: ${arg} requires a value`));
        process.exit(1);
      }
      switch (arg) {
        case "-e":
        case "--extension":
          extensions.push(value);
          break;
        case "--profile":
          profile = value;
          break;
        case "--protect":
          protect = value;
          break;
        case "--unprotect":
          unprotect = value;
          break;
        case "--create-profile":
          createProfile = value;
          break;
        case "--edit-profile":
          editProfile = value;
          break;
        case "--delete-profile":
          deleteProfile = value;
          break;
      }
      i++; // Skip the value
      continue;
    }

    if (TUI_FLAGS.has(arg)) {
      flags.tui = true;
      continue;
    }

    if (flagOptions.has(arg)) {
      switch (arg) {
        case "-l":
        case "--list":
          flags.list = true;
          break;
        case "-h":
        case "--help":
          flags.help = true;
          break;
        case "-v":
        case "--version":
          flags.version = true;
          break;
        case "-s":
        case "--select":
          flags.select = true;
          break;
        case "-m":
        case "--minimal":
          flags.minimal = true;
          break;
        case "--profiles":
          flags.profiles = true;
          break;
        case "--no-extensions":
          // Ignored by launcher, but known so it won't go to nativeArgs
          break;
      }
      continue;
    }

    // Unknown option or positional - treat as native Pi argument
    nativeArgs.push(arg);
  }

  // Combine explicit passthrough (after --) with any remaining positionals from nativeArgs
  // If user used `--`, everything after it is literal prompt text.
  // If no `--`, nativeArgs contains Pi options; we'll split them in buildPiArgs.
  const passthrough = explicitPassthrough.length > 0 ? explicitPassthrough : [];

  return {
    list: flags.list,
    extensions,
    help: flags.help,
    version: flags.version,
    select: flags.select,
    tui: flags.tui,
    minimal: flags.minimal,
    profile,
    profiles: flags.profiles,
    "create-profile": createProfile,
    "edit-profile": editProfile,
    "delete-profile": deleteProfile,
    protect,
    unprotect,
    sessionId,
    passthrough,
    nativeArgs,
  };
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
      const ext = discovered.find((e) => e.path === extPath || e.stableId === extPath);
      if (ext) {
        const isProtected = config.protectedExtensions.includes(ext.identifier);
        const protectedMark = isProtected ? chalk.cyan(" ●") : "";
        const identColor = isProtected ? chalk.cyan : chalk.white;
        console.log("    " + identColor(ext.identifier) + protectedMark + chalk.gray("  →  ") + chalk.dim(ext.path));
      } else {
        console.log(chalk.red("    [MISSING]") + chalk.gray("  →  ") + chalk.dim(extPath));
      }
    }
    if (profile.skills !== undefined) console.log(`    ${chalk.magenta("skills")} (${profile.skills.length})`);
    if (profile.prompts !== undefined) console.log(`    ${chalk.magenta("prompts")} (${profile.prompts.length})`);
    if (hasLegacyMcpSettings(profile)) console.log(chalk.yellow("    Legacy MCP overrides are no longer applied."));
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
  resources: DiscoveredResources,
): Promise<void> {
  if (config.profiles[name]) {
    console.error(chalk.red(`Profile "${name}" already exists.`));
    process.exit(1);
  }

  console.log(chalk.bold(`\nCreating profile "${name}"`));
  console.log(chalk.gray("Select extensions, skills, and prompt templates for this profile (protected extensions will be added automatically)\n"));

  const selected = await runInteractiveResourceSelection(resources, config, {}, false);
  if (!selected) return;
  const selectedPaths = selected.extensions;
  
  // Filter out protected extensions from the profile (they're added automatically at launch)
  const protectedPaths = config.protectedExtensions
    .map((id) => discovered.find((ext) => ext.identifier === id)?.path)
    .filter((p): p is string => !!p);
  
  const profileExtensions = selectedPaths.filter((p) => !protectedPaths.includes(p));
  
  config.profiles[name] = {
    name,
    extensions: profileReferences(discovered, profileExtensions),
    skills: profileReferences(resources.skills, selected.skills),
    prompts: profileReferences(resources.prompts, selected.prompts),
  };
  
  saveConfig(config);
  console.log(chalk.green(`\nProfile "${name}" created with ${profileExtensions.length} extension(s), ${selected.skills.length} skill(s), and ${selected.prompts.length} prompt template(s).`));
  console.log(chalk.gray("Protected extensions will be included automatically at launch."));
}

/**
 * Edit an existing profile.
 */
async function editProfile(
  name: string,
  config: LauncherConfig,
  discovered: DiscoveredExtension[],
  resources: DiscoveredResources,
): Promise<void> {
  const profile = config.profiles[name];
  if (!profile) {
    console.error(chalk.red(`Profile "${name}" not found.`));
    process.exit(1);
  }

  console.log(chalk.bold(`\nEditing profile "${name}"`));
  console.log(chalk.gray("Current extensions:"));
  for (const extPath of profile.extensions) {
    const ext = discovered.find((e) => e.path === extPath || e.stableId === extPath);
    if (ext) {
      console.log("  " + chalk.white(ext.identifier) + chalk.gray("  →  ") + chalk.dim(ext.path));
    } else {
      console.log(chalk.red("  [MISSING]") + chalk.gray("  →  ") + chalk.dim(extPath));
    }
  }
  console.log();

  const selected = await runInteractiveResourceSelection(resources, config, {}, false);
  if (!selected) return;
  const selectedPaths = selected.extensions;
  
  // Filter out protected extensions from the profile
  const protectedPaths = config.protectedExtensions
    .map((id) => discovered.find((ext) => ext.identifier === id)?.path)
    .filter((p): p is string => !!p);
  
  const profileExtensions = selectedPaths.filter((p) => !protectedPaths.includes(p));
  
  profile.extensions = profileReferences(discovered, profileExtensions);
  profile.skills = profileReferences(resources.skills, selected.skills);
  profile.prompts = profileReferences(resources.prompts, selected.prompts);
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

  let resolvedProfile: { paths: string[]; identifiers: string[] };
  try {
    resolvedProfile = resolveProfileReferences(profile.extensions, discovered, "extensions")!;
  } catch (error) {
    console.error(chalk.red(`Profile "${profileName}" cannot be launched: ${(error as Error).message}`));
    process.exit(1);
  }

  // Get protected extension paths
  const protectedPaths = config.protectedExtensions
    .map((id) => discovered.find((ext) => ext.identifier === id)?.path)
    .filter((p): p is string => !!p);

  // Migrate legacy absolute paths after resolving them on this machine.
  if (profile.extensions.some((reference, index) => reference !== resolvedProfile.identifiers[index])) {
    profile.extensions = resolvedProfile.identifiers;
    saveConfig(config);
    console.log(chalk.gray(`Migrated profile "${profileName}" to portable resource identifiers.`));
  }
  return [...new Set([...resolvedProfile.paths, ...protectedPaths])];
}

function hasLegacyMcpSettings(profile: Profile | undefined): boolean {
  return !!(profile?.disabledMcp?.length || Object.keys(profile?.mcpServers ?? {}).length);
}

function warnLegacyMcpSettings(profile: Profile | undefined): void {
  if (hasLegacyMcpSettings(profile)) {
    console.warn(chalk.yellow("This profile's legacy MCP overrides are no longer applied. Pi uses its normal MCP settings; use --no-mcp to disable MCP for this run."));
  }
}

function getProfileResources(
  profileName: string,
  config: LauncherConfig,
  resources: DiscoveredResources,
): ResourceSelection {
  const profile = config.profiles[profileName];
  if (!profile) return {};
  let skillsResult;
  let promptsResult;
  try {
    skillsResult = profile.skills === undefined ? undefined : resolveProfileReferences(profile.skills, resources.skills, "skills");
    promptsResult = profile.prompts === undefined ? undefined : resolveProfileReferences(profile.prompts, resources.prompts, "prompt templates");
  } catch (error) {
    console.error(chalk.red(`Profile "${profileName}" cannot be launched: ${(error as Error).message}`));
    process.exit(1);
  }
  if (skillsResult && profile.skills?.some((reference, index) => reference !== skillsResult.identifiers[index])) profile.skills = skillsResult.identifiers;
  if (promptsResult && profile.prompts?.some((reference, index) => reference !== promptsResult.identifiers[index])) profile.prompts = promptsResult.identifiers;
  if (skillsResult || promptsResult) saveConfig(config);
  return { skills: skillsResult?.paths, prompts: promptsResult?.paths };
}

/**
 * Let users choose a saved profile before opening the custom session builder.
 * The profile entries are intentionally color-coded so the launch choices are
 * easy to scan in the terminal.
 */
async function selectLaunchProfile(config: LauncherConfig): Promise<string | undefined> {
  const profileEntries = Object.entries(config.profiles).sort(([a], [b]) => a.localeCompare(b));
  if (profileEntries.length === 0) return undefined;

  try {
    return await select({
      message: "How would you like to launch Pi?",
      choices: [
        ...profileEntries.map(([name, profile]) => ({
          name: chalk.cyan(`▶  ${name}`) + chalk.gray(`  (${profile.extensions.length} extensions)`),
          value: name,
        })),
        {
          name: chalk.green("▶  All extensions") + chalk.gray("  (launch Pi normally)"),
          value: "__ALL__",
        },
        {
          name: chalk.magenta("✎  Build a custom session") + chalk.gray("  (choose resources interactively)"),
          value: "__CUSTOM__",
        },
      ],
      pageSize: 20,
    });
  } catch {
    console.log(chalk.yellow("Selection cancelled."));
    process.exit(0);
  }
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

async function selectResourcePaths(label: string, resources: DiscoveredResource[]): Promise<string[]> {
  if (resources.length === 0) return [];
  return checkbox({
    message: `Select ${label} to load:`,
    choices: resources
      .slice()
      .sort((a, b) => a.identifier.localeCompare(b.identifier))
      .map((resource) => ({
        name: `${resource.identifier} ${chalk.gray(`[${resource.source}]`)}`,
        value: resource.path,
        checked: true,
      })),
    pageSize: 20,
  });
}

async function promptDashboardOptions(
  resources: DiscoveredResources,
  locks: DashboardLocks,
): Promise<string[] | undefined> {
  let options: DashboardOptions = defaultDashboardOptions(resources.codemodeDefault ?? false, resources.toolSearchDefault ?? false);
  try {
    if (!locks.mode) {
      options.inMemory = await confirm({
        message: "Use an in-memory session?",
        default: options.inMemory,
      });
      if (!options.inMemory) {
        options.mode = await select({
          message: "Session mode:",
          choices: SESSION_MODES.map(({ value, label }) => ({ name: label, value })),
          default: options.mode,
        });
      }
    } else {
      options.inMemory = !!locks.cliInMemory;
    }

    if (!locks.name) {
      options.name = await input({ message: "Session name (optional):", default: options.name });
    }
    if (!locks.mode && !options.inMemory && options.mode === "open") {
      options.session = await input({ message: "Existing session ID:", default: options.session });
    }
    if (!locks.tools && resources.builtinToolSearchEnabled) {
      options.toolSearch = await confirm({
        message: "Enable tool search?",
        default: options.toolSearch,
      });
    }
    if (!locks.tools && resources.builtinCodemodeEnabled) {
      options.codemode = await confirm({
        message: "Enable codemode?",
        default: options.codemode,
      });
    }
    while (true) {
      try {
        return dashboardPiArgs(options, locks, resources.builtinToolSearchEnabled, resources.builtinCodemodeEnabled);
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes("existing session ID")) throw error;
        console.log(chalk.yellow(error.message));
        options.session = await input({ message: "Existing session ID:", default: options.session });
      }
    }
  } catch {
    console.log(chalk.yellow("\nSelection cancelled."));
    return undefined;
  }
}

async function runInteractiveResourceSelection(
  resources: DiscoveredResources,
  config: LauncherConfig,
  locks: DashboardLocks = {},
  includeLaunchOptions = true,
): Promise<(CustomSessionSelection & { piArgs: string[] }) | undefined> {
  const extensions = await runInteractiveSelection(resources.extensions, config);

  const skillsFilter = hideResourcesFromDeselectedPackages(resources.skills, resources.extensions, extensions);
  console.log(chalk.bold("\nSkill Selection"));
  printHiddenResources("skill", skillsFilter.removed);
  const skills = await selectResourcePaths("skills", skillsFilter.kept);

  const promptsFilter = hideResourcesFromDeselectedPackages(resources.prompts, resources.extensions, extensions);
  console.log(chalk.bold("\nPrompt Template Selection"));
  printHiddenResources("prompt template", promptsFilter.removed);
  const prompts = await selectResourcePaths("prompt templates", promptsFilter.kept);

  if (!includeLaunchOptions) return { extensions, skills, prompts, piArgs: [] };
  console.log(chalk.bold("\nLaunch Options"));
  const piArgs = await promptDashboardOptions(resources, locks);
  if (!piArgs) return undefined;
  return { extensions, skills, prompts, piArgs };
}

/**
 * Print a notice for resources hidden because their package's extensions were
 * all deselected; Pi starts with them disabled.
 */
function printHiddenResources(label: string, removed: DiscoveredResource[]): void {
  if (removed.length === 0) return;
  const names = removed.map((resource) => `${resource.identifier} ${chalk.gray(`[${resource.source}]`)}`).join(", ");
  console.log(chalk.gray(`Hidden ${removed.length} ${label}${removed.length === 1 ? "" : "s"} from deselected extension packages (Pi starts with them disabled): ${names}\n`));
}

/**
 * Build Pi arguments from selected resources.
 */
// Pi options that consume a following value. Once a true positional prompt is
// encountered, retain every remaining argument after Pi's option terminator so
// prompt arguments stay literal (including arguments beginning with `-`).
const LEGACY_PI_VALUE_OPTIONS = new Set([
  "--agent-dir", "--api-key", "--base-url", "--model", "--mode", "--provider", "--session",
  "--session-dir", "--session-id", "--system-prompt", "--thinking", "--theme",
  "--extension", "-e", "--prompt", "-p",
]);

function stripRestartSessionArgs(args: string[]): string[] {
  const sessionFlags = new Set(["--continue", "-c", "--resume", "-r"]);
  const sessionValues = new Set(["--session", "--session-id", "--fork", "--name", "-n"]);
  const result: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (sessionFlags.has(arg)) continue;
    if (sessionValues.has(arg)) { index += 1; continue; }
    result.push(arg);
    if (arg !== "-p" && PI_VALUE_OPTIONS.has(arg) && index + 1 < args.length) result.push(args[++index]!);
  }
  return result;
}

function stripRestartSessionArgsFromPassthrough(args: string[]): string[] {
  const split = splitPiPassthrough(args);
  const nativeArgs = stripRestartSessionArgs(split.nativeArgs);
  return split.promptArgs.length > 0 ? [...nativeArgs, "--", ...split.promptArgs] : nativeArgs;
}

function splitPiPassthrough(args: string[]): { nativeArgs: string[]; promptArgs: string[] } {
  const nativeArgs: string[] = [];
  let index = 0;
  while (index < args.length && args[index]!.startsWith("-")) {
    const option = args[index]!;
    nativeArgs.push(option);
    index += 1;
    if (LEGACY_PI_VALUE_OPTIONS.has(option) && index < args.length) {
      nativeArgs.push(args[index]!);
      index += 1;
    }
  }
  return { nativeArgs, promptArgs: args.slice(index) };
}

function buildPiArgs(
  extensionPaths: string[],
  passthrough: string[],
  nativeArgs: string[] = [],
  resources: ResourceSelection = {},
  literalPassthrough = false,
): string[] {
  const splitPassthrough = literalPassthrough
    ? { nativeArgs: [], promptArgs: passthrough }
    : splitPiPassthrough(passthrough);
  const piArgs = ["--no-extensions", ...nativeArgs, ...splitPassthrough.nativeArgs];
  for (const extPath of extensionPaths) piArgs.push("-e", extPath);
  if (resources.skills) {
    piArgs.push("--no-skills");
    for (const path of resources.skills) piArgs.push("--skill", path);
  }
  if (resources.prompts) {
    piArgs.push("--no-prompt-templates");
    for (const path of resources.prompts) piArgs.push("--prompt-template", path);
  }
  piArgs.push("--", ...splitPassthrough.promptArgs);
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
    profiles: Object.fromEntries(Object.entries(config.profiles).flatMap(([name, profile]) => {
      if (!Array.isArray(profile?.extensions)) return [];
      try {
        const resolved = resolveProfileReferences(profile.extensions, discovered, "extensions");
        return [[name, { extensions: resolved?.paths ?? [] }]];
      } catch {
        return [[name, { extensions: profile.extensions }]];
      }
    })),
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
  ipcDir: string,
  config: LauncherConfig,
  discovered: DiscoveredExtension[],
  initialSelectedPaths: string[],
  initialPassthrough: string[],
  builtinPaths: string[],
  initialProfileName?: string,
  initialNativeArgs: string[] = [],
  initialResources: ResourceSelection = {},
  literalPassthrough = false,
): Promise<number> {
  const companionExtPath = resolve(__dirname, "..", "extensions", "pi-launch-companion", "index.ts");
  // Only companion IPC is temporary. Pi keeps its normal agent, session, and project configuration.
  setupIpcDirectory(ipcDir, config, discovered, initialSelectedPaths, initialPassthrough);
  writeFileSync(join(ipcDir, "launch-selection.json"), JSON.stringify({
    profileName: initialProfileName,
    extensions: initialSelectedPaths,
  }, null, 2));
  
  // Environment for the child process
  const childEnv = {
    ...process.env,
    PI_LAUNCH_IPC_DIR: ipcDir,
  };

  // This will hold the current child process
  let currentChild: ReturnType<typeof spawn> | null = null;
  let currentSelectedPaths = initialSelectedPaths;
  let currentPassthrough = initialPassthrough;
  let exitCode: number | null = null;
  let shutdownRequested = false;
  let restartInProgress = false;
  let completeManaged: ((code: number) => void) | null = null;
  const forwardSignal = (signal: "SIGINT" | "SIGTERM") => {
    if (currentChild) currentChild.kill(signal);
    else completeManaged?.(128 + (signal === "SIGINT" ? 2 : 15));
  };
  // Install handlers before announcing startup so an external signal cannot
  // arrive in the gap between the launch message and child-process setup.
  process.once("SIGINT", forwardSignal);
  process.once("SIGTERM", forwardSignal);

  console.log(chalk.green("Starting Pi with pi-launch-companion extension..."));
  const removeSignalHandlers = () => {
    process.removeListener("SIGINT", forwardSignal);
    process.removeListener("SIGTERM", forwardSignal);
  };
  
  const launchPiChild = (extensions: string[], passthrough: string[], sessionFile?: string, isRestartChild = false): Promise<number> => {
    // --no-extensions suppresses built-ins, so include the enabled built-ins the launch needs.
    const childExtensions = [...new Set([...extensions, ...builtinPaths, companionExtPath])];
    return new Promise((resolve, reject) => {
      const childPassthrough = isRestartChild && !literalPassthrough
        ? stripRestartSessionArgsFromPassthrough(passthrough) : passthrough;
      const childArgs = buildPiArgs(
        childExtensions,
        childPassthrough,
        isRestartChild ? stripRestartSessionArgs(initialNativeArgs) : initialNativeArgs,
        initialResources,
        literalPassthrough,
      );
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
      
      currentChild.on("exit", (code, signal) => {
        // Keep the launcher's contract stable when a child is terminated by a
        // signal: expose the conventional 128 + signal number exit code.
        const signalNumber = signal ? osConstants.signals[signal] : undefined;
        exitCode = code ?? (signalNumber ? 128 + signalNumber : 1);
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
    if (request.profileName) warnLegacyMcpSettings(config.profiles[request.profileName]);
    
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
    removeSignalHandlers();
    return code;
  } catch (error) {
    stopWatching();
    removeSignalHandlers();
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

function printRelaunchCommand(argv: string[], ipcDir?: string, reselect = false): void {
  let sessionId: string | undefined;
  let selection: { profileName?: string; extensions?: string[] } = {};
  if (ipcDir) {
    try {
      const info = JSON.parse(readFileSync(join(ipcDir, "session-info.json"), "utf8")) as { sessionId?: string; sessionFile?: string };
      // An in-memory session has an ID but no file to resume.
      if (!reselect || info.sessionFile) sessionId = info.sessionId;
    } catch { /* session metadata may not exist for an empty session */ }
    try {
      selection = JSON.parse(readFileSync(join(ipcDir, "launch-selection.json"), "utf8")) as typeof selection;
    } catch { /* selection metadata may not exist */ }
  }

  // The full custom selection cannot be serialized as extension flags. Reopen
  // the builder instead, keeping literal Pi arguments after the terminator.
  const separator = reselect ? argv.indexOf("--") : -1;
  const relaunchArgs: string[] = [];
  for (let index = 0; index < (separator < 0 ? argv.length : separator); index += 1) {
    const arg = argv[index]!;
    if (arg === "--continue" || arg === "-c" || arg === "--resume" || arg === "-r") continue;
    if (arg === "--session" || arg === "--session-id" || arg === "--fork") { index += 1; continue; }
    if (arg === "--profile" || arg === "--extension" || arg === "-e") { index += 1; continue; }
    if (arg === "--select" || arg === "-s" || arg === "--minimal") continue;
    relaunchArgs.push(arg);
  }
  if (!reselect) {
    if (selection.profileName) {
      relaunchArgs.push("--profile", selection.profileName);
    } else if (selection.extensions?.length) {
      for (const extension of selection.extensions) relaunchArgs.push("-e", extension);
    }
  }
  if (sessionId) relaunchArgs.push("--session-id", sessionId);
  if (separator >= 0) relaunchArgs.push(...argv.slice(separator));

  const command = ["pi-launch", ...relaunchArgs].map(formatRelaunchArg).join(" ");
  console.log(`\n${chalk.gray("Pi session closed.")}`);
  const label = reselect ? "Reopen the builder with:" : sessionId ? "Resume this session with:" : "Launch again with:";
  console.log(`${chalk.cyan(label)} ${chalk.bold(command)}`);
  console.log();
}

function validateTuiOptions(options: LauncherOptions, flag: string): void {
  const conflict = [
    [options.select, "--select"], [options.minimal, "--minimal"],
    [options.profile, "--profile"], [options.extensions.length, "--extension"],
    [options.list, "--list"], [options.profiles, "--profiles"],
    [options["create-profile"], "--create-profile"], [options["edit-profile"], "--edit-profile"],
    [options["delete-profile"], "--delete-profile"],
    [options.protect, "--protect"], [options.unprotect, "--unprotect"],
    [options.help, "--help"], [options.version, "--version"],
  ].find(([present]) => present);
  if (conflict) throw new Error(`${flag} cannot be combined with ${conflict[1]}.`);
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(`${flag} requires an interactive terminal (TTY input and output).`);
  }
}

/**
 * Main entry point.
 */
async function main(): Promise<void> {
  const cwd = process.cwd();
  const argv = process.argv.slice(2);
  // Preserve the existing initialization order unless a TUI option is used.
  const separator = argv.indexOf("--");
  const launcherArgs = separator < 0 ? argv : argv.slice(0, separator);
  const tuiFlag = launcherArgs.find((arg) => TUI_FLAGS.has(arg));
  const parsedOptions = parseCliArgs(argv);

  // These commands are fully local to pi-launch. Handle them before loading
  // Pi's installation, config, discovery graph, or performing any network I/O.
  if (parsedOptions.help) {
    showHelp();
    return;
  }
  if (parsedOptions.version) {
    showVersion();
    return;
  }

  const tuiOptions = tuiFlag ? parsedOptions : undefined;
  if (tuiOptions && tuiFlag) validateTuiOptions(tuiOptions, tuiFlag);
  let { cliPath, installRoot } = resolvePiInstallation();

  const options = tuiOptions ?? parsedOptions;
  const loadedConfig = loadConfigWithSource();
  const config = loadedConfig.config;
  if (loadedConfig.source === "local") {
    const userConfigPath = getUserConfigPath();
    if (existsSync(userConfigPath)) {
      console.log(chalk.yellow(`Using local config ${loadedConfig.sourcePath}; the user config at ${userConfigPath} is ignored.`));
    }
  }
  const nonLaunchCommand = options.list || options.profiles || options["create-profile"] ||
    options["edit-profile"] || options["delete-profile"] || options.protect || options.unprotect;
  const updateCheckDisabled = process.env.PI_LAUNCH_NO_UPDATE_CHECK === "1";
  if (!nonLaunchCommand && config.checkForUpdates && !updateCheckDisabled && checkForPiUpdate(config, cliPath, installRoot)) {
    ({ cliPath, installRoot } = resolvePiInstallation());
  }

  // Discover against the same agent directory and explicit trust choice Pi sees.
  const piOptions = [...options.nativeArgs, ...(options.tui ? [] : splitPiPassthrough(options.passthrough).nativeArgs)];
  let agentDirOverride: string | undefined;
  let projectTrustOverride: boolean | undefined;
  for (let index = 0; index < piOptions.length; index++) {
    const flag = piOptions[index]!;
    if (flag === "--agent-dir") {
      agentDirOverride = piOptions[++index];
      if (!agentDirOverride) throw new Error("--agent-dir requires a directory.");
    } else if (PI_VALUE_OPTIONS.has(flag)) {
      index++;
    } else if (flag === "--approve" || flag === "-a") {
      projectTrustOverride = true;
    } else if (flag === "--no-approve" || flag === "-na") {
      projectTrustOverride = false;
    }
  }
  const agentDir = resolveAgentDirectory(agentDirOverride);
  const discoveredResources = await discoverResources(cwd, agentDir, projectTrustOverride);
  const discovered = discoveredResources.extensions;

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
      const origin = loadedConfig.sourcePath ?? "built-in defaults";
      console.error(chalk.red(`pi-launch: Protected extension not found: "${protectedId}" (from ${origin})`));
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
    await createProfile(options["create-profile"]!, config, discovered, discoveredResources);
    process.exit(0);
  }

  if (options["edit-profile"]) {
    await editProfile(options["edit-profile"]!, config, discovered, discoveredResources);
    process.exit(0);
  }

  if (options["delete-profile"]) {
    await deleteProfile(options["delete-profile"]!, config);
    process.exit(0);
  }

  if (options.list) {
    // Display discovered extensions
    console.log(chalk.bold("Config:") + " " + chalk.gray(loadedConfig.sourcePath ?? "(built-in defaults)"));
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
    for (const [label, resources] of [["skills", discoveredResources.skills], ["prompt templates", discoveredResources.prompts]] as const) {
      console.log(`\n${chalk.bold(`Discovered ${label}:`)}`);
      if (resources.length === 0) console.log(chalk.gray("  (none)"));
      for (const resource of resources) console.log(`  ${chalk.white(resource.identifier)}${chalk.gray("  →  ")}${chalk.dim(resource.path)}`);
      console.log(chalk.green("Total:") + " " + chalk.bold(resources.length.toString()) + " " + chalk.gray(label));
    }
    if (config.protectedExtensions.length > 0) {
      console.log(chalk.cyan("Protected:") + " " + config.protectedExtensions.map((p) => chalk.bold.cyan(p)).join(chalk.gray(", ")));
    }
    process.exit(0);
  }

  const initialNativeArgs = [...options.nativeArgs, ...(options.sessionId ? ["--session-id", options.sessionId] : [])];
  const interactiveFlow = options.tui || options.select || (options.extensions.length === 0 && !options.minimal && !options.profile);
  const dashboardLocks = interactiveFlow ? readDashboardLocks(initialNativeArgs) : {};
  let dashboardArgs: string[] = [];
  let selectedPaths: string[];
  let selectedResources: ResourceSelection = {};
  let effectiveProfileName: string | undefined = options.profile;
  let launchAllExtensions = false;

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
    // Launch with profile; legacy profiles retain Pi's default skill/prompt discovery.
    selectedPaths = getProfileExtensions(options.profile, config, discovered);
    selectedResources = getProfileResources(options.profile, config, discoveredResources);
    warnLegacyMcpSettings(config.profiles[options.profile]);
    console.log(chalk.green(`Launching with profile "${options.profile}" (${selectedPaths.length} extensions)`));
  } else if (options.tui || options.select || (options.extensions.length === 0 && !options.minimal && !options.profile)) {
    // With no arguments, offer saved profiles first. --select (and commands
    // with passthrough arguments) continue to open the resource builder.
    const noArguments = process.argv.length === 2;
    const launchChoice = noArguments ? await selectLaunchProfile(config) : undefined;
    if (launchChoice === "__ALL__") {
      launchAllExtensions = true;
      selectedPaths = [];
    } else if (launchChoice && launchChoice !== "__CUSTOM__") {
      effectiveProfileName = launchChoice;
      selectedPaths = getProfileExtensions(launchChoice, config, discovered);
      selectedResources = getProfileResources(launchChoice, config, discoveredResources);
      warnLegacyMcpSettings(config.profiles[launchChoice]);
      console.log(chalk.green(`Launching with profile "${launchChoice}" (${selectedPaths.length} extensions)`));
    } else {
      const tuiSelection = options.tui
        ? await (await import("./tui.js")).runSessionBuilder(discoveredResources, config.protectedExtensions, dashboardLocks)
        : undefined;
      const selected = options.tui
        ? tuiSelection
        : await runInteractiveResourceSelection(discoveredResources, config, dashboardLocks);
      if (!selected) return; // The interactive flow has already restored or preserved the terminal.
      dashboardArgs = selected.piArgs ?? [];
      selectedPaths = selected.extensions;
      selectedResources = { skills: selected.skills, prompts: selected.prompts };
      effectiveProfileName = undefined;
      if (!options.tui && selectedPaths.length === 0 && selected.skills.length === 0 && selected.prompts.length === 0 && config.protectedExtensions.length === 0) {
        console.log(chalk.yellow("No extensions selected. Use --minimal or configure protected extensions."));
        process.exit(0);
      }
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
    const piArgs = buildPiArgs([], options.passthrough, [
      ...options.nativeArgs,
      ...(options.sessionId ? ["--session-id", options.sessionId] : []),
    ]);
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

  // "All extensions" means launch Pi directly, preserving its normal discovery
  // and startup behavior rather than applying pi-launch's resource filters.
  if (launchAllExtensions) {
    const splitPassthrough = splitPiPassthrough(options.passthrough);
    const piArgs = [
      ...(options.nativeArgs ?? []),
      ...(options.sessionId ? ["--session-id", options.sessionId] : []),
      ...splitPassthrough.nativeArgs,
    ];
    if (splitPassthrough.promptArgs.length > 0) piArgs.push("--", ...splitPassthrough.promptArgs);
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
  const ipcDir = join(tmpdir(), `pi-launch-ipc-${process.pid}-${Date.now()}`);
  
  const nativeArgs = [...initialNativeArgs, ...dashboardArgs];
  const dashboardLocksForBuiltins = readDashboardLocks(nativeArgs);
  const builtinPaths = [
    ...(discoveredResources.builtinMcpEnabled ? ["builtin:mcp"] : []),
    ...(discoveredResources.builtinToolSearchEnabled && dashboardLocksForBuiltins.cliToolSearch
      ? ["builtin:tool-search"] : []),
    ...(discoveredResources.builtinCodemodeEnabled && dashboardLocksForBuiltins.cliCodemode
      ? ["builtin:codemode"] : []),
  ];
  const relaunchArgv = dashboardArgs.length === 0 ? argv : [...launcherArgs, ...dashboardArgs, ...(separator < 0 ? [] : argv.slice(separator))];

  try {
    const exitCode = await launchPiManaged(
      cliPath,
      ipcDir,
      config,
      discovered,
      selectedPaths,
      options.passthrough,
      builtinPaths,
      effectiveProfileName,
      nativeArgs,
      selectedResources,
      options.tui,
    );
    printRelaunchCommand(relaunchArgv, ipcDir, options.tui);
    process.exitCode = exitCode;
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