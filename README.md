# pi-launch

A lightweight TypeScript CLI that wraps the installed Pi coding agent and supports launching it with an explicit selection of extensions, skills, and prompt templates.

## Overview

Pi 1.9.1 does not expose a public API for session-scoped extension unloading. This launcher provides an alternative without modifying Pi core or persistent configuration.

## Features

- **Resource Discovery**: Uses Pi's existing resource discovery mechanisms to find configured extensions, skills, and prompt templates
- **Explicit Selection**: Select exactly which extensions to load using `--extension <identifier>` (repeatable)
- **Independent Resource Selection**: Interactive selection filters extensions, skills, and prompt templates; resources that belong to a package whose extensions were all deselected are hidden and start disabled
- **Default Interactive Behavior**: When no arguments are given, saved profiles appear as color-coded launch choices, with options to launch Pi with all extensions or open the custom resource builder
- **In-session Switching**: Launcher-managed sessions load a companion extension; use `/extensions` to change active extensions and restart while resuming the same conversation
- **Profiles**: Save and reuse named selections of extensions, skills, prompt templates, and session-scoped MCP servers
- **Protected Extensions**: Configure extensions that must always be loaded and cannot be deselected
- **Minimal Mode**: Launch with only protected extensions using `--minimal`
- **Filtered Launch**: Filtered resource types use Pi's `--no-*` flags and repeatable resource flags; legacy profiles retain Pi's default discovery
- **Passthrough**: All remaining arguments are forwarded to Pi, including session resume flags (`--continue`, `--resume`, `--session`, etc.)
- **Cross-platform**: Works on Windows CMD and Linux
- **Version Check**: Compares installed Pi with the latest npm version at startup and reports updates with a changelog link
- **Optional Auto-Update**: Pi self-updating is disabled by default and can be enabled with `autoUpdate: true`
- **Session MCP Isolation**: Selectively enable global/project MCP servers without modifying either source `mcp.json`
- **Preserves Behavior**: Working directory, environment, terminal interaction, and process exit codes are preserved

## Installation

```bash
cd pi-launch
npm install
npm run build
npm link  # optional, makes `pi-launch` available globally
```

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

# Interactive selection for extensions, skills, and prompt templates
pi-launch --select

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
      "extensions": ["C:\\Users\\Cody\\.pi\\agent\\extensions\\plan-mode\\index.ts"],
      "skills": ["C:\\Users\\Cody\\.pi\\agent\\skills\\align-docs\\SKILL.md"],
      "prompts": ["C:\\Users\\Cody\\.pi\\agent\\prompts\\plan-goal.md"]
    }
  }
}
```

### Pi Version Checks and Updates

At the start of every `pi-launch` command, the launcher compares `pi --version` with:

```bash
npm view @earendil-works/pi-coding-agent version
```

When a newer version is available, it reports both versions and prints the corresponding release link, such as `https://github.com/earendil-works/pi/releases/tag/v1.10.0`.

Automatic updates are disabled by default:

```json
{
  "autoUpdate": false
}
```

Set `autoUpdate` to `true` to allow pi-launch to run Pi's `pi update pi` self-update command. No update is performed when it is false.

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

Profiles persist across launcher invocations. Invalid profiles or unresolved extensions prevent launching (fail closed).

### Interactive Selection

Run `pi-launch --select` (or `pi-launch` with arguments) to open the interactive checkbox menus. Running `pi-launch` with no arguments first shows saved profiles as color-coded launch choices, followed by options to launch Pi with all extensions or build a custom session:

- **Navigation**: ↑/↓ arrows
- **Toggle**: Space bar
- **Select All / Invert**: `a` / `i` keys
- **Confirm**: Enter
- **Cancel**: Ctrl+C (exits without launching Pi)
- **Protected extensions**: Shown with "protected" status, pre-checked and disabled
- **Skills and prompts**: Each has its own selector; selecting none explicitly disables discovery for that type
- **Package-linked resources are hidden with their extensions**: Skills and prompt templates that belong to a package whose extensions were all deselected are removed from their selection list, so Pi starts with them disabled (a notice names what was hidden). Auto-discovered skills from `~/.pi/agent/skills` and `~/.agents/skills` are never linked to extension packages and always remain selectable
- **Backward compatibility**: Profiles without `skills` or `prompts` fields retain Pi's normal discovery

### Session-scoped MCP selection

Custom sessions and profiles discover MCP servers from both `~/.pi/agent/mcp.json` and
`.pi/mcp.json`. The selector checks every discovered server by default and stores only
unchecked names in the profile's `disabledMcp` field:

```json
{
  "name": "work",
  "extensions": [],
  "disabledMcp": ["jira"]
}
```

Pi-launch writes a temporary agent directory containing the selected MCP subset, while
copying normal settings, models, and credentials. It starts Pi with project trust disabled
for that process, so the original project and global `mcp.json` files are never modified
or loaded in addition to the session config. The selection is preserved across `/extensions`
restarts and in the printed relaunch command. Legacy profiles without `disabledMcp` keep
all discovered servers enabled.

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

## Limitations

- Pi 1.9.1 does not support session-scoped extension unloading; this launcher works around it by using `--no-extensions` with explicit `-e` arguments
- Extension filtering is per-launch only; persistent configuration is not modified
- Some extensions may have side effects on startup that persist even when not explicitly selected (if they were previously loaded in the session)
- Interactive selection requires a TTY; not suitable for CI/CD pipelines (use explicit `-e`, `--profile`, or `--minimal` instead)
- `-p` short option not available for `--profile` (conflicts with Pi's `-p` print mode)
- Named profiles and in-session restarting are not implemented (future milestones)

## Environment Variables

| Variable | Description |
|----------|-------------|
| `PI_LAUNCH_DEBUG=1` | Enable debug output |

## License

MIT