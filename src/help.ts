import chalk from "chalk";

export function showHelp(): void {
  const heading = (text: string) => chalk.bold.cyan(text);
  const option = (text: string) => chalk.green(text);
  const value = (text: string) => chalk.yellow(text);
  const command = (text: string) => chalk.cyan(text);
  const comment = (text: string) => chalk.gray(text);

  console.log(`
${chalk.bold.magenta("pi-launch")} ${chalk.gray("—")} ${chalk.white("Launch Pi with selected extensions, skills, and prompt templates")}

${heading("Usage")}
  ${command("pi-launch")} ${option("[options]")} ${chalk.gray("[--]")} ${value("[pi-args...]")}

${heading("Options")}
  ${option("-l, --list")}                  List discovered extensions, skills, and prompt templates
  ${option("-e, --extension")} ${value("<id>")}        Select an extension to load ${comment("(repeatable)")}
  ${option("-s, --select")}                Select extensions, skills, and prompt templates
      ${option("--tui, --TUI")}            Open the full-screen session builder (TTY required)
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

  ${option("--profile")} loads a saved profile. ${option("--select")} opens the resource selectors.
  ${option("--tui")} (alias ${option("--TUI")}) replaces ${option("--select")} for a custom session.
  It cannot be combined with another launcher mode. Pi arguments are forwarded;
  arguments after ${option("--")} remain literal. The dashboard can set a session name, select
  how to open the session, and enable tool search or codemode. Explicit Pi options take precedence.
  With no arguments, saved profiles are shown as color-coded launch choices before
  options to launch Pi normally with all extensions or open the interactive
  selector/custom resource builder. Commands with arguments open the builder directly.

  Resource selections are independent. Selecting no skills or prompt templates explicitly
  disables discovery for that resource type. Legacy profiles without resource fields retain
  Pi's normal discovery. Managed launches use Pi's normal agent directory, settings,
  and MCP configuration. Legacy profile MCP overrides are not applied. Pass Pi's
  ${option("--no-mcp")} to disable MCP for a run.

  Before launching Pi, pi-launch can compare the installed Pi version with npm. New
  versions are reported with a changelog link. Discovery commands such as --help,
  --version, and --list do not contact npm. Set checkForUpdates to false in config.json
  (or PI_LAUNCH_NO_UPDATE_CHECK=1) to disable the check. Set autoUpdate to true to
  enable Pi's self-update command; it is false by default.

  ${option("--minimal")} loads only protected extensions. Remaining arguments are
  forwarded to Pi, including ${option("--continue")}, ${option("--resume")}, and ${option("--session")}.

  Inside a launcher-managed Pi session, use ${chalk.bold.magenta("/extensions")} to change
  active extensions and resume the same conversation after a controlled restart.

${heading("Examples")}
  ${command("pi-launch --list")}                           ${comment("# Show all discovered resources")}
  ${command("pi-launch -e plan-mode -e todo")}             ${comment("# Explicit extension selection")}
  ${command("pi-launch -e npm:pi-subagents --continue")}   ${comment("# Resume with pi-subagents")}
  ${command("pi-launch --select")}                         ${comment("# Select extensions, skills, and prompts")}
  ${command("pi-launch --tui")}                             ${comment("# Full-screen session builder")}
  ${command("pi-launch --minimal")}                        ${comment("# Protected extensions only")}
  ${command("pi-launch --profile my-profile")}             ${comment("# Launch a saved resource profile")}
  ${command("pi-launch --create-profile work")}            ${comment("# Save resource selections")}
  ${command('pi-launch "analyze this code"')}              ${comment("# Select resources, then run")}

${heading("Environment")}
  ${option("PI_LAUNCH_DEBUG")}=${value("1")}            Enable debug output
  ${option("PI_LAUNCH_NO_UPDATE_CHECK")}=${value("1")}  Disable the Pi npm version check
`);
}

export function showVersion(): void {
  console.log("pi-launch 0.4.0");
}
