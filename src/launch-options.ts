export const PI_VALUE_OPTIONS = new Set([
  "--agent-dir", "--api-key", "--base-url", "--exclude-tools", "-xt", "--fork", "--model", "--models",
  "--mode", "--name", "-n", "--provider", "--session", "--session-dir", "--session-id", "--system-prompt",
  "--thinking", "--theme", "--tui-mode", "--tools", "-t", "--extension", "-e", "--prompt", "-p",
]);

export const SESSION_MODES = [
  { value: "new", label: "New session" },
  { value: "continue", label: "Continue latest" },
  { value: "resume", label: "Pick a session" },
  { value: "open", label: "Open by session ID" },
] as const;

export interface DashboardOptions {
  mode: typeof SESSION_MODES[number]["value"];
  name: string;
  session: string;
  inMemory: boolean;
  toolSearch: boolean;
  codemode: boolean;
}

export const defaultDashboardOptions = (codemode = false, toolSearch = false): DashboardOptions => ({ mode: "new", name: "", session: "", inMemory: false, toolSearch, codemode });

export interface DashboardLocks {
  mode?: string;
  name?: string;
  tools?: string;
  cliToolSearch?: boolean;
  cliCodemode?: boolean;
  cliInMemory?: boolean;
}

export function readDashboardLocks(args: readonly string[]): DashboardLocks {
  const locks: DashboardLocks = {};
  for (let index = 0; index < args.length; index++) {
    const flag = args[index]!;
    if (flag === "--") break;
    // Pi's -p is a print-mode switch, not a value option. It only remains in
    // PI_VALUE_OPTIONS for the launcher's legacy passthrough splitting.
    const value = flag !== "-p" && PI_VALUE_OPTIONS.has(flag) ? args[++index] : undefined;
    switch (flag) {
      case "--no-session":
        locks.cliInMemory = true;
        // Fall through: the session controls are locked.
      case "--session": case "--session-id": case "--fork":
      case "--resume": case "-r": case "--continue": case "-c":
        locks.mode = flag;
        break;
      case "--name": case "-n":
        locks.name = value || flag;
        break;
      case "--tools": case "-t": {
        const entries = value?.split(",").map((entry) => entry.trim()) ?? [];
        if (entries.some((entry) => ["tool_search", "+tool_search"].includes(entry))) locks.cliToolSearch = true;
        if (entries.some((entry) => ["codemode", "+codemode"].includes(entry))) locks.cliCodemode = true;
        locks.tools = flag;
        break;
      }
      case "--no-tools": case "-nt": case "--no-builtin-tools": case "-nbt": case "--exclude-tools": case "-xt":
        locks.tools = flag;
        break;
    }
  }
  return locks;
}

export function dashboardPiArgs(
  options: DashboardOptions,
  locks: DashboardLocks,
  toolSearchAvailable: boolean,
  codemodeAvailable = true,
): string[] {
  const args: string[] = [];
  if (!locks.mode && options.inMemory) {
    args.push("--no-session");
  } else if (!locks.mode) {
    switch (options.mode) {
      case "continue": args.push("--continue"); break;
      case "resume": args.push("--resume"); break;
      case "open": {
        const id = options.session.trim();
        // Pi can create a new file for a path-like --session value. This
        // control takes only IDs, which Pi resolves against existing sessions.
        if (!id || /[\\/]/.test(id) || id.endsWith(".jsonl")) throw new Error("Enter an existing session ID, not a file path.");
        args.push("--session", id);
        break;
      }
    }
  }
  if (!locks.name && options.name.trim()) args.push("--name", options.name.trim());
  const tools = [];
  if (!locks.tools && toolSearchAvailable && options.toolSearch) tools.push("+tool_search");
  if (!locks.tools && codemodeAvailable && options.codemode) tools.push("+codemode");
  if (tools.length > 0) args.push("--tools", tools.join(","));
  return args;
}
