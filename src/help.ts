import chalk from "chalk";

export function showHelp(): void {
  const heading = (text: string) => chalk.bold.cyan(text);
  const option = (text: string) => chalk.green(text);
  const value = (text: string) => chalk.yellow(text);
  const command = (text: string) => chalk.cyan(text);
  const comment = (text: string) => chalk.gray(text);

  console.log(`
${chalk.bold.magenta("pi-launch")} ${chalk.gray("—")} ${chalk.white("Launch Pi with an explicit extension selection")}

${heading("Usage")}
  ${command("pi-launch")} ${option("[options]")} ${chalk.gray("[--]")} ${value("[pi-args...]")}

${heading("Options")}
  ${option("-l, --list")}                  List discovered extensions and their sources
  ${option("-e, --extension")} ${value("<id>")}        Select an extension to load ${comment("(repeatable)")}
  ${option("-s, --select")}                Open interactive resource selection menu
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

  ${option("--profile")} loads a saved profile. ${option("--select")} opens the interactive selector.
  With no explicit selection or profile, the selector opens automatically for extensions,
  skills, and prompt templates.

  ${option("--minimal")} loads only protected extensions. Remaining arguments are
  forwarded to Pi, including ${option("--continue")}, ${option("--resume")}, and ${option("--session")}.

  Inside a launcher-managed Pi session, use ${chalk.bold.magenta("/extensions")} to change
  active extensions and resume the same conversation after a controlled restart.

${heading("Examples")}
  ${command("pi-launch --list")}                           ${comment("# Show available extensions")}
  ${command("pi-launch -e plan-mode -e todo")}             ${comment("# Explicit extension selection")}
  ${command("pi-launch -e npm:pi-subagents --continue")}   ${comment("# Resume with pi-subagents")}
  ${command("pi-launch --select")}                         ${comment("# Interactive selection")}
  ${command("pi-launch --minimal")}                        ${comment("# Protected extensions only")}
  ${command("pi-launch --profile my-profile")}             ${comment("# Launch a saved profile")}
  ${command("pi-launch --create-profile work")}            ${comment("# Create a profile")}
  ${command('pi-launch "analyze this code"')}              ${comment("# Select extensions, then run")}

${heading("Environment")}
  ${option("PI_LAUNCH_DEBUG")}=${value("1")}    Enable debug output
`);
}

export function showVersion(): void {
  console.log("pi-launch 0.4.0");
}
