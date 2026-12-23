export interface SettingsManagerType {
  getExtensionPaths(): string[];
  getPackages(): string[];
}

export interface SettingsManagerConstructor {
  new (...args: unknown[]): SettingsManagerType;
  create(cwd: string, agentDir?: string): SettingsManagerType;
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
}

export type McpServerConfig = Record<string, unknown>;

export interface ResourceSelection {
  skills?: string[];
  prompts?: string[];
}

export interface LauncherOptions {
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
  sessionId: string | undefined;
  mcpDisabled: string[];
  passthrough: string[];
}

export interface Profile extends ResourceSelection {
  name: string;
  extensions: string[];
  /** Session-scoped MCP servers registered by the pi-launch companion. */
  mcpServers?: Record<string, McpServerConfig>;
  /** MCP servers disabled for this profile/session. These servers from the global or project mcp.json will be excluded. */
  disabledMcp?: string[];
}

export interface LauncherConfig {
  autoUpdate: boolean;
  protectedExtensions: string[];
  theme: string;
  profiles: Record<string, Profile>;
}

export interface RestartRequest {
  type: "restart";
  extensions: string[];
  mcpServers?: Record<string, McpServerConfig>;
  profileName?: string;
  sessionId: string;
  sessionFile: string;
  sessionDir: string;
  cwd: string;
  passthroughArgs: string[];
  disabledMcp?: string[];
  mcpOverride?: boolean;
}
