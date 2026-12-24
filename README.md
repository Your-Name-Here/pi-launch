# pi-launch

A lightweight TypeScript CLI that wraps the installed Pi coding agent and supports launching it with an explicit selection of extensions, skills, and prompt templates.

## Overview

Pi (verified against 1.11.0) does not expose a public API for session-scoped extension unloading. This launcher provides an alternative without modifying Pi core or persistent configuration.

## Features

- **Resource Discovery**: Uses Pi's existing resource discovery mechanisms to find configured extensions, skills, and prompt templates
- **Explicit Selection**: Select exactly which extensions to load using `--extension <identifier>` (repeatable)
- **Independent Resource Selection**: Interactive selection filters extensions, skills, and prompt templates; resources that belong to a package whose extensions were all deselected are hidden and start disabled
- **Default Interactive Behavior**: When no arguments are given, saved profiles appear as color-coded launch choices, with options to launch Pi with all extensions or open the custom resource builder
- **In-session Switching**: Launcher-managed sessions load a companion extension; use `/extensions` to change active extensions and restart while resuming the same conversation
- **Profiles**: Save and reuse named selections of extensions, skills, and prompt templates
- **Protected Extensions**: Configure extensions that must always be loaded and cannot be deselected
- **Minimal Mode**: Launch with only protected extensions using `--minimal`
- **Session Builder (opt-in)**: `pi-launch --tui` opens a full-screen dashboard for composing a session, including launch options such as session name, resume mode, in-memory sessions, tool search, and codemode
- **Filtered Launch**: Filtered resource types use Pi's `--no-*` flags and repeatable resource flags; legacy profiles retain Pi's default discovery
- **Passthrough**: All remaining arguments are forwarded to Pi, including session resume flags (`--continue`, `--resume`, `--session`, etc.)
- **Cross-platform**: Works on Windows CMD and Linux
- **Version Check**: Compares installed Pi with the latest npm version at startup and reports updates with a changelog link
- **Optional Auto-Update**: Pi self-updating is disabled by default and can be enabled with `autoUpdate: true`
- **Normal Pi Configuration**: Managed launches reuse Pi’s agent directory and let Pi handle its own settings, packages, sessions, and MCP configuration
- **Preserves Behavior**: Working directory, environment, terminal interaction, and process exit codes are preserved

## Installation

Install the published CLI from npm:

```bash
npm install --global pi-launch
```

To build from source instead:

```bash
git clone https://github.com/Your-Name-Here/pi-launch.git
cd pi-launch
npm install
npm run build
npm link  # optional, makes `pi-launch` available globally
```

The project is distributed both as source on GitHub and as an npm package. The npm package includes the compiled CLI, documentation, and MIT license.

## Project governance and security

- [`CONTRIBUTING.md`](CONTRIBUTING.md) explains development, testing, and pull-request practices.
- [`SECURITY.md`](SECURITY.md) explains private vulnerability reporting and the trust boundaries of this launcher.
- [`CHANGELOG.md`](CHANGELOG.md) documents the versioning policy and release process.

**Security boundary:** pi-launch executes Pi and user-installed or discovered extensions, skills, prompt templates, and packages with the current user's permissions. It is not a sandbox. Review resources before selecting them and do not run untrusted code in a directory containing sensitive data.

## Usage

```bash
# List all discovered extensions, skills, and prompt templates
pi-launch --list

# Launch Pi with only specific extensions
pi-launch -e plan-mode -e todo

# Select extensions, skills, and prompt templates interactively
pi-launch --select

# Launch with npm package extension
pi-launch -e npm:pi-subagents

# Resume a session with a different extension selection
pi-launch -e codex-usage --continue

# Opt in to the full-screen session builder
pi-launch --tui

# Default behavior - choose a saved profile (color-coded) or build a custom session
pi-launch

# Arguments still open the custom resource builder
pi-launch "analyze this code"

# Launch with only protected extensions
pi-launch --minimal

# Profile management
pi-launch --profile my-profile              # Launch with saved profile
pi-launch --profiles                        # List available profiles
pi-launch --create-profile work             # Create profile interactively
pi-launch --edit-profile work               # Edit existing profile
pi-launch --delete-profile work             # Delete profile

# Forward Pi-specific arguments
pi-launch -e plan-mode --provider anthropic --model claude-3-5-sonnet -p "task"
pi-launch --profile work --continue         # Resume session with profile
```

### Options

| Option | Short | Description |
|--------|-------|-------------|
| `--list` | `-l` | List discovered extensions, skills, and prompt templates |
| `--extension <id>` | `-e` | Select an extension to load (repeatable); skills and prompts are selected interactively or through profiles |
| `--select` | `-s` | Open interactive resource selection menus |
| `--tui`, `--TUI` | | Open the full-screen session builder directly (requires TTY input and output) |
| `--minimal` | `-m` | Launch with only protected extensions |
| `--profile <name>` | | Launch using a saved profile (no short option - conflicts with Pi's `-p`) |
| `--profiles` | | List available profiles |
| `--create-profile <name>` | | Create a new profile using interactive selector |
| `--edit-profile <name>` | | Edit an existing profile interactively |
| `--delete-profile <name>` | | Delete a profile after confirmation |
| `--help` | `-h` | Show help |
| `--version` | `-v` | Show version |

### Extension Identifiers

Extensions can be identified by:
- **Directory name**: `plan-mode`, `todo`, `goal-mode` (for extensions in `.pi/agent/extensions/`)
- **Package name**: `npm:pi-subagents`, `npm:pi-gortex` (for npm packages)
- **Git source**: `git:github.com/user/repo` (for Git-installed packages)
- **File path**: Full or relative path to the extension entry point

The identifier matching supports exact match and prefix match.

## Configuration

Configuration is global by default: on Windows use `%APPDATA%\pi-launch\config.json`; on Linux/macOS use `~/.config/pi-launch/config.json`. A repository-local `config.json` overrides the global file for development; if neither exists, `config.default.json` is used. The layer in effect is printed by `--list`, and a warning appears whenever a repository-local config shadows the global one. Errors that fail closed (for example a protected extension that is no longer discovered) name the config file the value came from:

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

### Pi Version Checks and Updates

Before launching Pi, the launcher can compare `pi --version` with:

```bash
npm view @earendil-works/pi-coding-agent version
```

When a newer version is available, it reports both versions and prints the corresponding release link, such as `https://github.com/earendil-works/pi/releases/tag/v1.10.0`.

`--help` and `--version` are local commands: they work without a Pi installation and never access the network. Other non-launch commands, including `--list` and profile management, also skip the npm lookup. Update checks are enabled for launches by default, but can be disabled for privacy or offline use:

```json
{
  "checkForUpdates": false,
  "autoUpdate": false
}
```

You can also set `PI_LAUNCH_NO_UPDATE_CHECK=1` for one invocation. The check only reads the public npm package version; no project files or prompts are sent. Set `autoUpdate` to `true` to allow pi-launch to run Pi's `pi update pi` self-update command. No update is performed when it is false.

### Protected Extensions

- Protected extensions are **always loaded** and **cannot be deselected** in the interactive menu
- They are automatically included in any explicit selection (`-e`), profile, or interactive selection
- In `--minimal` mode, only protected extensions are loaded
- If a protected extension is not found in the discovered list, the launcher fails closed with an error

### In-session extension switching

When launched by `pi-launch`, Pi includes a companion extension. Use `/extensions` in the Pi command prompt to:

- review and toggle active extensions (protected extensions remain enabled)
- select a saved profile
- cancel without restarting when the selection is unchanged

The launcher gracefully shuts down and relaunches Pi with the new extension set, preserving the working directory and session file. The companion is temporary and is not stored in profiles. Ordinary Pi exits terminate `pi-launch` normally.

## Profiles

Profiles are named, reusable resource selections stored in the same global `config.json`:

- **Create**: `pi-launch --create-profile <name>` opens independent selectors; selected extensions, skills, and prompts are saved (protected extensions are excluded from the profile since they're added automatically at launch)
- **List**: `pi-launch --profiles` shows all profiles with their extensions and resource-selection counts
- **Launch**: `pi-launch --profile <name>` launches Pi with the profile's extensions plus protected extensions and applies explicit skill/prompt filters when present
- **Edit**: `pi-launch --edit-profile <name>` opens independent selectors for the profile's resources
- **Delete**: `pi-launch --delete-profile <name>` prompts for confirmation then deletes the profile

Profiles persist across launcher invocations using portable resource identifiers rather than absolute filesystem paths. Package resources use their package source and path within the package; top-level resources use their scope, type, and identifier. Existing path-based profiles are migrated automatically when their resources can be discovered. Missing or ambiguous resources fail closed with an actionable diagnostic.

### Interactive Selection

Run `pi-launch --select` (or `pi-launch` with arguments) to open the interactive checkbox menus. Running `pi-launch` with no arguments first shows saved profiles as color-coded launch choices, followed by options to launch Pi with all extensions or build a custom session:

![pi-launch initial launch list](docs/images/initial-launch-list.png)

*Initial launch list shown when `--tui` is not passed.*

![pi-launch extension selection](docs/images/extension-selection.png)

*Extension selection screen.*

- **Navigation**: ↑/↓ arrows
- **Toggle**: Space bar
- **Select All / Invert**: `a` / `i` keys
- **Confirm**: Enter
- **Cancel**: Ctrl+C (exits without launching Pi)
- **Protected extensions**: Shown with "protected" status, pre-checked and disabled
- **Skills and prompts**: Each has its own selector; selecting none explicitly disables discovery for that type
- **Package-linked resources are hidden with their extensions**: Skills and prompt templates that belong to a package whose extensions were all deselected are removed from their selection list, so Pi starts with them disabled (a notice names what was hidden). Auto-discovered skills from `~/.pi/agent/skills` and `~/.agents/skills` are never linked to extension packages and always remain selectable
- **Backward compatibility**: Profiles without `skills` or `prompts` fields retain Pi's normal discovery

### Full-screen session builder (opt-in)

Run `pi-launch --tui` (or `pi-launch --TUI`) instead of `pi-launch --select` to open the Blessed dashboard. It shows extensions, skills, and prompt templates with live counts and a preview of what will load. Without either flag, the launcher uses the Inquirer menus.

![pi-launch base TUI](docs/images/base-tui.png)

*Base TUI session builder.*

Use ↑/↓ to move, Space to toggle or edit, Tab/Shift+Tab to switch panels, and `r` to reset. Enter launches Pi; when editing a text field, Enter saves the field without launching. `q`, Esc, or Ctrl+C cancels the builder when you’re not editing. Protected extensions remain enabled, and the same package filtering applies to skills and prompts.

In **Launch Options**, **In-memory session** is a separate toggle at the top. Turn it on with Space to start an unsaved session (`--no-session`); it temporarily disables resume options. When it’s off (the default), Space on **Session** cycles through New, Continue latest (`--continue`), Pick a session in Pi (`--resume`), and Open by existing ID (`--session`). The **Name** field sets Pi’s session display name (`--name`). **Tool search** and **Codemode** are off by default; turn either on to add its `+name` entry to `--tools` when Pi’s built-in extension is available. Explicit session, name, or tool arguments lock their corresponding controls so the builder can’t overwrite them. Leaving the panel untouched adds no flags.

`--tui` requires an interactive terminal and cannot be combined with another launcher mode (such as `--select`, `--profile`, `--minimal`, or `-e`). Pi options (including `--tui-mode`) can still be passed before `--`, and arguments after `--` are forwarded literally. For example: `pi-launch --tui --model my-model -- "Review these changes"`.

### Pi configuration and MCP

Managed launches and `/extensions` restarts use Pi’s normal agent directory, installed packages, and project trust rules. The launcher keeps a temporary directory only for communication with its companion extension; it does not copy the agent configuration or credentials.

Pi reads its own MCP configuration. Managed launches keep the built-in MCP extension when Pi’s resource settings enable it. If project trust has not been decided yet, the launcher does not force MCP on; select from project resources after establishing trust or explicitly pass Pi’s `--approve` for a trusted project.

The launcher no longer applies legacy profile fields `disabledMcp` and `mcpServers`, and rejects `--mcp-disabled` rather than silently ignoring it. To disable all MCP for a run, pass Pi’s `--no-mcp` before `--`.

## How It Works

1. **Version check**: Compares the installed Pi version with npm and optionally runs Pi's self-update command
2. **Discovery**: Uses Pi's `SettingsManager` and `DefaultPackageManager` to discover all configured extensions, skills, and prompt templates
3. **Validation**: Validates all protected extensions and profile resources exist in the discovered lists (fail closed)
4. **Filtering**: For explicitly selected skills or prompts, passes Pi `--no-skills` / `--skill` or `--no-prompt-templates` / `--prompt-template` flags
3. **Resolution**: Maps user-provided identifiers to actual extension file paths
4. **Launch**: When extensions are explicitly selected:
   - Adds `--no-extensions` to disable automatic discovery
   - Adds `-e <path>` for each selected extension (including protected)
   - Forwards all remaining arguments to Pi

## Verification

Run the test suite:

```bash
npm test
```

Tests cover:
- Discovery and listing
- Argument parsing
- Extension resolution
- Process launching
- Failure handling (invalid/ambiguous identifiers)
- Protected extension enforcement (fail closed, bulk deselection prevention)
- Minimal mode
- Session resume with different extension selection
- Argument forwarding to Pi
- Interactive selection (manual verification)
- Profile CRUD operations
- Profile persistence
- Protected extension inclusion in profiles
- Fail-closed validation for profiles

## Acceptance Criteria

| ID | Criteria | Status |
|----|----------|--------|
| AC-1 | Discovery accurately reflects Pi's configured extension inventory | ✅ |
| AC-2 | Explicit selection loads only the requested extensions | ✅ |
| AC-3 | Invalid or ambiguous extension identifiers produce actionable errors | ✅ |
| AC-4 | Normal launches preserve existing Pi behavior | ✅ |
| AC-5 | Native Pi arguments are forwarded correctly | ✅ |
| AC-6 | Existing conversations can be resumed with a different extension selection | ✅ |
| AC-7 | Persistent Pi configuration remains unchanged | ✅ |
| AC-8 | Terminal interaction and child-process exit codes behave correctly | ✅ |
| M2-1 | `--select` opens interactive extension selection menu | ✅ |
| M2-2 | Default checkbox selections match Pi's configured extensions | ✅ |
| M2-3 | Extension names and sources displayed | ✅ |
| M2-4 | Individual and bulk selection/deselection supported | ✅ |
| M2-5 | Protected extensions remain selected and cannot be deselected | ✅ |
| M2-6 | `--minimal` launches with only protected extensions | ✅ |
| M2-7 | Protected extensions automatically included in filtered launches | ✅ |
| M2-8 | Cancellation handled without launching Pi | ✅ |
| M2-9 | Existing Pi argument forwarding and session resumption preserved | ✅ |
| M3-1 | Profiles can be created, listed, edited, deleted, and launched | ✅ |
| M3-2 | Profile selections persist across launcher invocations | ✅ |
| M3-3 | Protected extensions are included regardless of profile contents | ✅ |
| M3-4 | Launching a profile loads only its selected and protected extensions | ✅ |
| M3-5 | Invalid profiles or unresolved extensions prevent launching | ✅ |
| M3-6 | Cancelling an interactive operation leaves configuration unchanged | ✅ |
| M3-7 | Existing launcher commands and Pi argument forwarding remain functional | ✅ |
| M3-8 | Default behavior offers color-coded saved profiles before the custom selector | ✅ |
| M4-1 | The session builder opens only with `--tui`/`--TUI` and is skipped entirely otherwise, including after `--` | ✅ |
| M4-2 | The builder preserves the approved layout, bullets, cursor styling, and subtitle | ✅ |
| M4-3 | Confirmation tears down Blessed and launches one Pi; cancellation restores the terminal without launching | ✅ |
| M4-4 | Launch options set session name, resume mode, in-memory sessions, tool search, and codemode; explicit CLI arguments take precedence | ✅ |
| M4-5 | Passthrough and literal `--` arguments survive a builder launch and the printed relaunch command | ✅ |

## Limitations

- Pi does not support session-scoped extension unloading; this launcher works around it by using `--no-extensions` with explicit `-e` arguments
- Extension filtering is per-launch only; persistent configuration is not modified
- Some extensions may have side effects on startup that persist even when not explicitly selected (if they were previously loaded in the session)
- Interactive selection requires a TTY; not suitable for CI/CD pipelines (use explicit `-e`, `--profile`, or `--minimal` instead)
- `-p` short option not available for `--profile` (conflicts with Pi's `-p` print mode)
- The `--tui` dashboard has been verified through automated tests that render its cells and drive its input, but not manually in a live Windows terminal

## Environment Variables

| Variable | Description |
|----------|-------------|
| `PI_LAUNCH_DEBUG=1` | Enable debug output |
| `PI_LAUNCH_NO_UPDATE_CHECK=1` | Disable the Pi npm version check for one invocation |

## License

MIT