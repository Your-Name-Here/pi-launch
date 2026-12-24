# pi-launch Guide

This guide documents supported environments, interactive behavior, configuration, Pi passthrough, and verification details. For a quick command reference, see the [README](../README.md).

## Installation

Install the published preview CLI from npm:

```bash
npm install --global pi-launch@next
```

pi-launch requires Node.js 20 or newer and an installed Pi agent. To build from source, see the development instructions in [`CONTRIBUTING.md`](../CONTRIBUTING.md).

## Supported environments

pi-launch requires **Node.js 20 or newer**. Pi must already be installed and discoverable in its normal agent directory; this project is verified against Pi 1.11.0. The launcher uses Pi's installed settings, packages, sessions, project trust, and MCP configuration rather than creating a separate Pi installation.

| Environment | Support and requirements |
|-------------|--------------------------|
| Windows | CLI launches work from PowerShell, Windows Terminal, and other terminals that provide normal stdin/stdout streams. Windows Terminal is recommended for the Blessed dashboard because it provides reliable ANSI/VT rendering. |
| Linux | CLI launches work from a normal shell. The dashboard requires a real interactive terminal with both stdin and stdout attached to a TTY. |
| Non-TTY / CI | Direct launches and Pi argument passthrough are supported. Inquirer menus (`--select`, profiles, and the no-argument chooser) and the Blessed dashboard (`--tui`) are interactive and require a TTY; use `-e`, `--profile`, `--minimal`, or Pi's native options in automation. |

Pi's default agent directory is `%USERPROFILE%\\.pi\\agent` on Windows and `~/.pi/agent` on Linux. Set `PI_CODING_AGENT_DIR` or pass Pi's `--agent-dir` when using a different installation. pi-launch does not support launch commands without a compatible Pi installation; `--help` and `--version` remain local commands.

## Option ownership and passthrough

The following options belong to pi-launch:

- `--list` / `-l`
- `--extension <id>` / `-e`
- `--select` / `-s`
- `--tui` / `--TUI`
- `--minimal` / `-m`
- `--profile`, `--profiles`, `--create-profile`, `--edit-profile`, and `--delete-profile`
- `--protect` and `--unprotect`
- `--help` / `-h` and `--version` / `-v`

Other options are treated as Pi options and passed through. Common examples include `--provider`, `--model`, `--mode`, `--session`, `--continue`, `--resume`, `--name`, `--tools`, `--no-mcp`, `--tui-mode`, and `-p` (Pi print mode). `--tui` is pi-launch's builder flag; Pi's related option is `--tui-mode`.

Put `--` before literal prompt arguments or values that must not be interpreted by the launcher. Everything after it is forwarded unchanged.

## Configuration and environment variables

Configuration is global by default: on Windows use `%APPDATA%\\pi-launch\\config.json`; on Linux/macOS use `~/.config/pi-launch/config.json`. A repository-local `config.json` overrides the global file for development; if neither exists, `config.default.json` is used. `PI_LAUNCH_CONFIG` can override the config path. The active layer is printed by `--list`, and a warning appears whenever a repository-local config shadows the global one.

Example:

```json
{
  "autoUpdate": false,
  "protectedExtensions": ["codex-usage", "jev-router"],
  "theme": "default",
  "profiles": {
    "work": {
      "name": "work",
      "extensions": ["top-level:user:extension:plan-mode"],
      "skills": ["top-level:user:skill:align-docs"],
      "prompts": ["top-level:user:prompt:plan-goal"]
    }
  }
}
```

| Variable | Description |
|----------|-------------|
| `PI_LAUNCH_DEBUG=1` | Enable debug output |
| `PI_LAUNCH_NO_UPDATE_CHECK=1` | Disable the Pi npm version check for one invocation |
| `PI_LAUNCH_CONFIG=<path>` | Override the config file path |
| `PI_CODING_AGENT_DIR=<path>` | Override Pi's agent directory used for discovery and launches |

## Pi version checks and updates

Before launching Pi, the launcher can compare `pi --version` with:

```bash
npm view @earendil-works/pi-coding-agent version
```

When a newer version is available, it reports both versions and prints the corresponding release link. `--help`, `--version`, `--list`, and profile-management commands do not contact npm. Update checks are enabled for launches by default, but can be disabled with `checkForUpdates: false` or `PI_LAUNCH_NO_UPDATE_CHECK=1`. The check only reads the public npm package version; no project files or prompts are sent. Set `autoUpdate` to `true` to allow pi-launch to run Pi's `pi update pi` self-update command.

## Protected extensions and profiles

Protected extensions are always loaded, cannot be deselected, and are automatically included in explicit selections, profiles, and interactive sessions. `--minimal` loads only protected extensions. If a protected extension is missing, the launcher fails closed.

Profiles are reusable resource selections stored in `config.json`:

- `--create-profile <name>` creates a profile with independent extension, skill, and prompt selectors.
- `--profiles` lists profiles.
- `--profile <name>` launches a profile with protected extensions included.
- `--edit-profile <name>` edits a profile.
- `--delete-profile <name>` deletes a profile after confirmation.

Profiles use portable resource identifiers. Existing path-based profiles are migrated when their resources can be discovered. Missing or ambiguous resources fail closed with an actionable diagnostic.

## Interactive selection

Run `pi-launch --select` (or `pi-launch` with arguments) to open the Inquirer checkbox menus. With no arguments, pi-launch first offers saved profiles, a normal launch with all extensions, and a custom session.

The no-argument chooser deliberately keeps the saved-profile and **All extensions** entries as immediate launches. Those entries do not present launch-option prompts and preserve the profile or Pi-default behavior selected. Choose **Build a custom session** to configure session mode, in-memory sessions, session name, tool search, or codemode. Explicit `--profile <name>` launches are also direct; use Pi's native flags when you need to override those options.

![pi-launch initial launch list](images/initial-launch-list.png)

*Initial launch list shown when `--tui` is not passed.*

![pi-launch extension selection](images/extension-selection.png)

*Extension selection screen.*

- **Navigation:** Up/down arrows
- **Toggle:** Space
- **Select all / invert:** `a` / `i`
- **Confirm:** Enter
- **Cancel:** Ctrl+C exits without launching Pi
- **Protected extensions:** Pre-checked and disabled
- **Resource filters:** Skills and prompts have independent selectors; selecting none explicitly disables discovery for that type
- **Package filtering:** Skills and prompt templates from a package whose extensions were all deselected are hidden and start disabled
- **Compatibility:** Profiles without `skills` or `prompts` retain Pi's normal discovery
- **Chooser behavior:** Saved-profile and **All extensions** choices from the no-argument chooser intentionally bypass launch options; only **Build a custom session** presents those prompts.

Interactive selection requires a TTY and is not suitable for CI/CD pipelines.

## Full-screen session builder

Run `pi-launch --tui` or `pi-launch --TUI` to open the opt-in Blessed dashboard. Without either flag, pi-launch uses the Inquirer menus.

![pi-launch base TUI](images/base-tui.png)

*Base TUI session builder.*

The dashboard has extension, skill, prompt-template, launch-options, and preview panels. Use arrow keys to move, Space to toggle or edit, Tab/Shift+Tab to switch panels, `r` to reset, and Enter to confirm. Enter while editing a text field saves that field; it does not launch until the dashboard itself is confirmed.

### Launch options

- **In-memory session:** toggles `--no-session` and temporarily disables resume options.
- **Session:** cycles through New, Continue latest (`--continue`), Pick a session in Pi (`--resume`), and Open by existing ID (`--session`).
- **Name:** sets Pi's session display name (`--name`).
- **Tool search** and **Codemode:** add `+tool_search` or `+codemode` to `--tools` when the corresponding Pi built-in extension is available. Both controls start from their respective entries in Pi's user-level `settings.json` `defaultTools` list when that setting is present; otherwise they default off. Missing or invalid settings safely use the off fallback.

Explicit session, name, or tool arguments lock their corresponding controls so the builder cannot overwrite them. Leaving the panel untouched adds no flags.

### Input, cancellation, and resize

The dashboard uses raw keyboard input. `q`, Esc, Ctrl+C, SIGINT, or SIGTERM cancel the builder, restore the terminal, and launch nothing. Blessed redraws the dashboard for normal terminal resize events; keep the terminal wide enough for the three resource panels. Very narrow or non-ANSI terminals are not supported for a reliable layout.

`--tui` requires both interactive stdin and stdout and cannot be combined with another launcher mode such as `--select`, `--profile`, `--minimal`, or `-e`. Pi options, including `--tui-mode`, can still be passed before `--`, and arguments after `--` are forwarded literally:

```bash
pi-launch --tui --model my-model -- "Review these changes"
```

## Pi configuration, MCP, and in-session switching

Managed launches and `/extensions` restarts use Pi's normal agent directory, installed packages, project trust rules, settings, sessions, and MCP configuration. pi-launch keeps only a temporary directory for communication with its companion extension; it does not copy agent configuration or credentials.

Pi reads its own MCP configuration. Managed launches keep the built-in MCP extension when Pi's resource settings enable it. If project trust has not been decided, pi-launch does not force MCP on; establish trust or explicitly pass Pi's `--approve` for a trusted project. To disable all MCP for a run, pass Pi's `--no-mcp` before `--`. Legacy profile fields `disabledMcp` and `mcpServers` are no longer applied, and `--mcp-disabled` is rejected.

Inside a launcher-managed Pi session, use `/extensions` to review and toggle active extensions, select a saved profile, or cancel without restarting when the selection is unchanged. The launcher relaunches Pi with the new extension set while preserving the working directory and session file. The companion extension is temporary and is not stored in profiles.

## Verification

Run the automated test suite:

```bash
npm test
```

The tests cover discovery and listing, argument parsing, extension resolution, process launching, failure handling, protected-extension enforcement, minimal mode, session resume, Pi argument forwarding, profile CRUD and persistence, fail-closed profile validation, non-TTY TUI diagnostics, Blessed teardown/cancellation, dashboard input/rendering, launch-option locking, literal `--` passthrough, and cleanup after managed launches.

Manual verification is still recommended:

1. Run `pi-launch --select` in a real terminal and cancel with Ctrl+C.
2. Run `pi-launch --tui`, resize the terminal, edit a session name, and cancel with Esc or Ctrl+C.
3. Confirm a real Pi launch with `--model`, `--continue`, `--no-mcp`, and a prompt after `--`.
4. Run a non-TTY command such as `pi-launch --minimal --continue` in your automation environment.

The test suite uses fake Pi installations and simulated TTY streams; it does not prove compatibility with every Windows console, terminal emulator, Pi version, extension, or project trust/MCP configuration.

## Limitations and unsupported behavior

- Pi does not support session-scoped extension unloading; pi-launch works around it with `--no-extensions` and explicit `-e` arguments.
- Extension filtering is per-launch only; persistent Pi configuration is not modified.
- Some extensions may have startup side effects that persist even when not explicitly selected.
- Interactive selection and the Blessed dashboard are not supported in CI, redirected input/output, or other non-TTY contexts.
- Reliable Blessed rendering on legacy or non-ANSI terminals, extremely narrow terminals, and terminal multiplexers with broken resize/escape-key handling is unsupported.
- `-p` is Pi's print-mode option, not the short form of pi-launch's `--profile`.
- Compatibility with other Pi releases, third-party extensions, unusual project trust states, and custom MCP setups is not guaranteed; test those combinations manually.
