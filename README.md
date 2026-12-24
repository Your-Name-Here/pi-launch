# pi-launch

A lightweight TypeScript CLI that wraps the installed Pi coding agent and supports launching it with an explicit selection of extensions, skills, and prompt templates.

## Overview

Pi (verified against 1.11.0) does not expose a public API for session-scoped extension unloading. This launcher provides an alternative without modifying Pi core or persistent configuration.

## Features

- **Resource Discovery**: Uses Pi's existing resource discovery mechanisms to find configured extensions, skills, and prompt templates
- **Explicit Selection**: Select exactly which extensions to load using `--extension <identifier>` (repeatable)
- **Independent Resource Selection**: Interactive selection filters extensions, skills, and prompt templates; resources that belong to a package whose extensions were all deselected are hidden and start disabled
- **Default Interactive Behavior**: When no arguments are given, saved profiles appear as color-coded launch choices, with options to launch Pi with all extensions or open the custom resource builder; profile and all-extension choices launch immediately, while launch options are available only in the custom builder
- **In-session Switching**: Launcher-managed sessions load a companion extension; use `/extensions` to change active extensions and restart while resuming the same conversation
- **Profiles**: Save and reuse named selections of extensions, skills, and prompt templates
- **Protected Extensions**: Configure extensions that must always be loaded and cannot be deselected
- **Minimal Mode**: Launch with only protected extensions using `--minimal`
- **Session Builder (opt-in)**: `pi-launch --tui` opens a full-screen dashboard for composing a session, including launch options such as session name, resume mode, in-memory sessions, tool search, and codemode
- **Filtered Launch**: Filtered resource types use Pi's `--no-*` flags and repeatable resource flags; legacy profiles retain Pi's default discovery
- **Passthrough**: All remaining arguments are forwarded to Pi, including session resume flags (`--continue`, `--resume`, `--session`, etc.)
- **Cross-platform**: Supports Node.js 20 or newer on Windows and Linux terminals
- **Version Check**: Compares installed Pi with the latest npm version at startup and reports updates with a changelog link
- **Optional Auto-Update**: Pi self-updating is disabled by default and can be enabled with `autoUpdate: true`
- **Normal Pi Configuration**: Managed launches reuse Pi’s agent directory and let Pi handle its own settings, packages, sessions, and MCP configuration
- **Preserves Behavior**: Working directory, environment, terminal interaction, and process exit codes are preserved; signal termination uses the conventional `128 + signal` exit code

## Installation

Install the published CLI from npm:

```bash
npm install --global pi-launch@next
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

## Supported environments

Requires Node.js 20+ and an installed Pi agent. See the [full guide](docs/guide.md) for Windows/Linux terminal support, TTY requirements, and non-TTY usage.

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

### Options owned by pi-launch

| Option | Short | Description |
|--------|-------|-------------|
| `--list` | `-l` | List discovered extensions, skills, and prompt templates |
| `--extension <id>` | `-e` | Select an extension to load (repeatable) |
| `--select` | `-s` | Open interactive resource selection menus |
| `--tui`, `--TUI` | | Open the full-screen session builder directly (requires TTY input and output) |
| `--minimal` | `-m` | Launch with only protected extensions |
| `--profile <name>` | | Launch using a saved profile (no short option; `-p` belongs to Pi) |
| `--profiles` | | List available profiles |
| `--create-profile <name>` | | Create a new profile using interactive selectors |
| `--edit-profile <name>` | | Edit an existing profile interactively |
| `--delete-profile <name>` | | Delete a profile after confirmation |
| `--protect [id]` / `--unprotect [id]` | | Add or remove a protected extension; omit the ID to select interactively |
| `--help` | `-h` | Show help |
| `--version` | `-v` | Show version |

All other options are treated as Pi options and passed through. This includes `--provider`, `--model`, `--mode`, `--session`, `--continue`, `--resume`, `--name`, `--tools`, `--no-mcp`, `--tui-mode`, and `-p` (Pi print mode). Put `--` before literal prompt arguments or values that must not be interpreted by the launcher; everything after it is forwarded unchanged. `--tui` is pi-launch's builder flag, not Pi's `--tui-mode` option.

### Extension Identifiers

Extensions can be identified by:
- **Directory name**: `plan-mode`, `todo`, `goal-mode` (for extensions in `.pi/agent/extensions/`)
- **Package name**: `npm:pi-subagents`, `npm:pi-gortex` (for npm packages)
- **Git source**: `git:github.com/user/repo` (for Git-installed packages)
- **File path**: Full or relative path to the extension entry point

The identifier matching supports exact match and prefix match.

## Configuration

Configuration details, profiles, update checks, and environment variables are documented in the [full guide](docs/guide.md).

For update checks, protected extensions, and in-session switching, see the [full guide](docs/guide.md).

## Profiles and interactive sessions

Profiles, Inquirer selection, the Blessed session builder, cancellation behavior, and Pi/MCP integration are covered in the [full guide](docs/guide.md).

When the no-argument chooser is shown, selecting a saved profile or **All extensions** is an immediate launch and intentionally skips the custom launch-options prompts. Choose **Build a custom session** to configure session mode, in-memory sessions, session name, tool search, or codemode before launching. The same rule applies to the chooser's profile and all-extension paths; explicit `--profile` launches also remain direct.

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

Run `npm test` for the automated suite. It covers core launching, resource selection, profiles, Pi passthrough, non-TTY diagnostics, and Blessed teardown/input behavior. See the [full guide](docs/guide.md) for manual verification steps and test limitations.

## Limitations and environment variables

See the [full guide](docs/guide.md) for unsupported environments, terminal limitations, configuration, and environment variables.

## License

MIT