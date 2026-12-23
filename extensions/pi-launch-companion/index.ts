/**
 * Companion extension for pi-launch in-session extension switching.
 */
import type { ExtensionAPI, ExtensionCommandContext, McpServerConfig } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import chalk from "chalk";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface ExtensionInfo { identifier: string; path: string; source: string }
interface Profile {
  name: string;
  extensions: string[];
  mcpServers?: Record<string, McpServerConfig>;
  disabledMcp?: string[];
}
interface RestartRequest {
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
}

const ipcDir = process.env.PI_LAUNCH_IPC_DIR;
const readJson = <T>(name: string, fallback: T): T => {
  if (!ipcDir) return fallback;
  try { return JSON.parse(readFileSync(join(ipcDir, name), "utf8")) as T; } catch { return fallback; }
};

async function selectExtensions(ctx: ExtensionCommandContext, active: string[], protectedIds: string[], all: ExtensionInfo[], profiles: Record<string, Profile>): Promise<{ paths: string[]; profile?: string } | undefined> {
  if (ctx.mode !== "tui") {
    await ctx.ui.notify("/extensions requires interactive Pi mode.", "error");
    return undefined;
  }

  const profileEntries = Object.keys(profiles).map((name) => ({ kind: "profile" as const, name, label: `Profile: ${name}`, value: `profile:${name}` }));
  const entries = all.map((ext) => ({ kind: "extension" as const, ext, label: `${ext.identifier} [${ext.source}]${protectedIds.includes(ext.identifier) ? " [protected]" : ""}`, value: ext.path }));
  const values = [...profileEntries, ...entries];

  const result = await ctx.ui.custom<{ paths: string[]; profile?: string } | undefined>((_tui, theme, keybindings, done) => {
    let cursor = 0;
    const selected = new Set(active);
    const selectable = values.filter((v) => !v.value.startsWith("profile:"));
    const protectedPaths = new Set(protectedIds.map((id) => all.find((e) => e.identifier === id)?.path).filter(Boolean) as string[]);
    for (const path of protectedPaths) selected.add(path);

    return {
      render(width: number): string[] {
        const lines = [theme.fg("accent", "Change active extensions (Space toggle, Enter apply, Esc cancel)"), ""];
        const visible = values.slice(Math.max(0, cursor - 8), cursor + 12);
        for (const item of visible) {
          const index = values.indexOf(item);
          const marker = index === cursor ? chalk.cyan("❯") : " ";
          if (item.kind === "profile") {
            lines.push(truncateToWidth(`${marker}${chalk.magenta("◆")} ${chalk.magenta.bold(item.label)}`, width));
            continue;
          }
          const isProtected = protectedPaths.has(item.value);
          const checked = selected.has(item.value) ? chalk.green("◉") : chalk.gray("○");
          const identifier = isProtected ? chalk.cyan.bold(item.ext.identifier) : chalk.white(item.ext.identifier);
          const source = chalk.gray(` [${item.ext.source}]`);
          const protectedLabel = isProtected ? chalk.yellow(" [protected]") : "";
          lines.push(truncateToWidth(`${marker}${checked} ${identifier}${source}${protectedLabel}`, width));
        }
        return lines;
      },
      handleInput(data: string): void {
        if (keybindings.matches(data, "tui.select.cancel")) { done(undefined); return; }
        if (keybindings.matches(data, "tui.select.up")) { cursor = Math.max(0, cursor - 1); return; }
        if (keybindings.matches(data, "tui.select.down")) { cursor = Math.min(values.length - 1, cursor + 1); return; }
        if (keybindings.matches(data, "tui.select.confirm")) {
          const item = values[cursor];
          if (item?.value.startsWith("profile:")) {
            const name = item.value.slice("profile:".length);
            const profile = profiles[name];
            if (profile) done({ paths: [...new Set([...profile.extensions, ...[...protectedPaths]])], profile: name });
          } else done({ paths: [...selected], profile: undefined });
          return;
        }
        if (data === " ") {
          const item = values[cursor];
          if (item && !item.value.startsWith("profile:") && !protectedPaths.has(item.value)) {
            if (selected.has(item.value)) selected.delete(item.value); else selected.add(item.value);
          }
        }
      },
      invalidate() {},
    };
  }, { overlay: true, blocked: { kind: "question", message: "Select extensions" } });

  return result;
}

async function selectMcpDisabled(ctx: ExtensionCommandContext, names: string[], initialDisabled: string[]): Promise<string[] | undefined> {
  if (names.length === 0) return [];
  const result = await ctx.ui.custom<string[] | undefined>((_tui, theme, keybindings, done) => {
    let cursor = 0;
    const enabled = new Set(names.filter((name) => !initialDisabled.includes(name)));
    return {
      render(width: number): string[] {
        const lines = [theme.fg("accent", "Select MCP servers (Space toggle, Enter apply, Esc cancel)"), ""];
        for (let index = 0; index < names.length; index += 1) {
          const marker = index === cursor ? chalk.cyan("❯") : " ";
          const checked = enabled.has(names[index]!) ? chalk.green("◉") : chalk.gray("○");
          lines.push(truncateToWidth(`${marker}${checked} ${names[index]}`, width));
        }
        return lines;
      },
      handleInput(data: string): void {
        if (keybindings.matches(data, "tui.select.cancel")) { done(undefined); return; }
        if (keybindings.matches(data, "tui.select.up")) { cursor = Math.max(0, cursor - 1); return; }
        if (keybindings.matches(data, "tui.select.down")) { cursor = Math.min(names.length - 1, cursor + 1); return; }
        if (keybindings.matches(data, "tui.select.confirm")) {
          done(names.filter((name) => !enabled.has(name)));
          return;
        }
        if (data === " ") {
          const name = names[cursor];
          if (name) enabled.has(name) ? enabled.delete(name) : enabled.add(name);
        }
      },
      invalidate() {},
    };
  }, { overlay: true, blocked: { kind: "question", message: "Select MCP servers" } });
  return result;
}

async function handleExtensions(_args: string, ctx: ExtensionCommandContext): Promise<void> {
  if (!ipcDir) { await ctx.ui.notify("pi-launch IPC is unavailable; this session is not launcher-managed.", "error"); return; }
  const sessionFile = ctx.sessionManager.getSessionFile();
  if (!sessionFile) { await ctx.ui.notify("No persisted conversation is available to resume yet.", "error"); return; }

  const all = readJson<ExtensionInfo[]>("all-extensions.json", []);
  const active = readJson<string[]>("active-extensions.json", []);
  const config = readJson<{ protectedExtensions: string[]; profiles: Record<string, Profile> }>("config.json", { protectedExtensions: [], profiles: {} });
  const result = await selectExtensions(ctx, active, config.protectedExtensions, all, config.profiles);
  if (!result) return;

  const mcpSelection = readJson<{ serverNames: string[]; disabledMcp: string[] }>("mcp-selection.json", { serverNames: [], disabledMcp: [] });
  const profileDisabled = result.profile && Array.isArray(config.profiles[result.profile]?.disabledMcp)
    ? config.profiles[result.profile]!.disabledMcp!
    : mcpSelection.disabledMcp;
  const disabledMcp = result.profile ? profileDisabled : await selectMcpDisabled(ctx, mcpSelection.serverNames, mcpSelection.disabledMcp);
  if (!disabledMcp) return;

  const paths = [...new Set(result.paths)];
  const currentDisabled = [...mcpSelection.disabledMcp].sort();
  const nextDisabled = [...disabledMcp].sort();
  const unchanged = paths.length === active.length && paths.every((path) => active.includes(path));
  const mcpUnchanged = currentDisabled.length === nextDisabled.length && currentDisabled.every((name, index) => name === nextDisabled[index]);
  if (unchanged && mcpUnchanged && !result.profile) { await ctx.ui.notify("Selection unchanged; no restart needed.", "info"); return; }

  const request: RestartRequest = {
    type: "restart", extensions: paths, profileName: result.profile,
    mcpServers: mcpSelection.serverNames.length > 0 ? readJson<Record<string, McpServerConfig>>("mcp-servers.json", {}) : undefined,
    disabledMcp,
    sessionId: ctx.sessionManager.getSessionId(), sessionFile,
    sessionDir: ctx.sessionManager.getSessionDir(), cwd: ctx.cwd,
    passthroughArgs: readJson<string[]>("passthrough-args.json", []),
  };
  writeFileSync(join(ipcDir, "restart-request.json"), JSON.stringify(request, null, 2));
  await ctx.ui.notify("Restarting Pi with the new extension selection…", "info");
  ctx.shutdown();
}

export default function (pi: ExtensionAPI): void {
  pi.on("session_start", async (_event, ctx) => {
    if (ipcDir) {
      writeFileSync(join(ipcDir, "session-info.json"), JSON.stringify({
        sessionId: ctx.sessionManager.getSessionId(),
        sessionFile: ctx.sessionManager.getSessionFile(),
        cwd: ctx.cwd,
      }, null, 2));
    }
  });

  pi.registerCommand("extensions", {
    description: "Change active pi-launch extensions and restart this session",
    handler: handleExtensions,
  });
}
