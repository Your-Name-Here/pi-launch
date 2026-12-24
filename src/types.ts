export interface SettingsManagerType {
  getExtensionPaths(): string[];
  getPackages(): string[];
}

export interface SettingsManagerConstructor {
  new (...args: unknown[]): SettingsManagerType;
  create(cwd: string, agentDir?: string, options?: { projectTrusted?: boolean }): SettingsManagerType;
}

export interface PackageManagerType {
  resolve(): Promise<ResolvedPaths>;
  resolveExtensionSources(sources: string[]): Promise<ResolvedPaths>;
}

export interface ResolvedResource {
  path: string;
  enabled: boolean;
  metadata: PathMetadata;
}

export interface PathMetadata {
  source: string;
  scope: string;
  origin: "package" | "top-level";
  baseDir?: string;
  packageRoot?: string;
  changelogPath?: string;
}

export interface ResolvedPaths {
  extensions: ResolvedResource[];
  skills: ResolvedResource[];
  prompts: ResolvedResource[];
  themes: ResolvedResource[];
  installFailures?: PackageInstallFailure[];
}

export interface PackageInstallFailure {
  source: string;
  scope: string;
  message: string;
}

export interface DiscoveredResource {
  /** Stable, cross-platform reference persisted in profiles. */
  stableId: string;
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

export type DiscoveredExtension = DiscoveredResource;

export interface DiscoveredResources {
  extensions: DiscoveredExtension[];
  skills: DiscoveredResource[];
  prompts: DiscoveredResource[];
  builtinMcpEnabled: boolean;
  builtinToolSearchEnabled: boolean;
  builtinCodemodeEnabled: boolean;
  /** User-level defaults from Pi's settings.json, when explicitly configured. */
  toolSearchDefault?: boolean;
  codemodeDefault?: boolean;
}

export type McpServerConfig = Record<string, unknown>;

export interface ResourceSelection {
  skills?: string[];
  prompts?: string[];
}

export interface CustomSessionSelection {
  extensions: string[];
  skills: string[];
  prompts: string[];
}

export interface LauncherOptions {
  list: boolean;
  extensions: string[];
  help: boolean;
  version: boolean;
  select: boolean;
  tui: boolean;
  minimal: boolean;
  profile: string | undefined;
  profiles: boolean;
  "create-profile": string | undefined;
  "edit-profile": string | undefined;
  "delete-profile": string | undefined;
  protect: string | undefined;
  unprotect: string | undefined;
  sessionId: string | undefined;
  passthrough: string[];
}

export interface Profile extends ResourceSelection {
  name: string;
  extensions: string[];
  /** Legacy MCP settings retained in existing profiles, but no longer applied. */
  mcpServers?: Record<string, McpServerConfig>;
  disabledMcp?: string[];
}

export interface LauncherConfig {
  /** Check npm for newer Pi releases before launching Pi. */
  checkForUpdates: boolean;
  autoUpdate: boolean;
  protectedExtensions: string[];
  theme: string;
  profiles: Record<string, Profile>;
}

export interface RestartRequest {
  type: "restart";
  extensions: string[];
  profileName?: string;
  sessionId: string;
  sessionFile: string;
  sessionDir: string;
  cwd: string;
  passthroughArgs: string[];
}
