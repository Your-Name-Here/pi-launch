// Isolate CLI routing from machine-local Pi and Inquirer state. The Blessed
// dashboard and managed launch path still run; the child only records inputs.
import { register } from "node:module";
import { PassThrough } from "node:stream";
import { join } from "node:path";

const fakeModule = (source) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
const fixture = process.env.TUI_TEST_ROOT;
register("./cli-loader.mjs", { parentURL: import.meta.url });
/* registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!context.parentURL?.endsWith("/dist/cli.js")) return nextResolve(specifier, context);
    if (specifier === "./tui.js") {
      if (!process.env.TUI_TEST_KEY) throw new Error("Unexpected Blessed import");
      console.log("TUI imported");
    }
    if (specifier === "./update-check.js") return fakeModule("export const checkForPiUpdate = () => false;");
    if (specifier === "./config.js") {
      const actual = new URL("./config.js", context.parentURL).href;
      return fakeModule(`export * from ${JSON.stringify(actual)};
        export const loadConfigWithSource = () => ({ source: 'built-in', config: {
          protectedExtensions: ['locked'], theme: 'default', profiles: {
            work: { extensions: [] }, legacy: { extensions: [], disabledMcp: ['postgres'] }
          }
        } });`);
    }
    if (specifier === "./discovery.js") {
      const resource = (identifier, path) => ({ identifier, path, enabled: true, source: "local", scope: "user", origin: "top-level" });
      const installed = { cliPath: join(fixture, "fake-pi.mjs"), installRoot: fixture };
      const actual = new URL("./discovery.js", context.parentURL).href;
      const resources = {
        extensions: [resource("locked", "/extensions/locked.ts")],
        skills: [resource("skill", "/skills/skill.md")],
        prompts: [resource("prompt", "/prompts/prompt.md")],
        builtinMcpEnabled: !process.env.TUI_TEST_MCP_DISABLED,
        builtinToolSearchEnabled: true,
        builtinCodemodeEnabled: true,
      };
      return fakeModule(`export { resolveAgentDirectory } from ${JSON.stringify(actual)};
        export const resolvePiInstallation = () => (${JSON.stringify(installed)});
        export const discoverResources = async (_cwd, agentDir, projectTrust) => {
          console.log('Discovery: ' + JSON.stringify({ agentDir, projectTrust }));
          return (${JSON.stringify(resources)});
        };`);
    }
    if (specifier === "@inquirer/prompts") return fakeModule(`
      export const select = async ({message}) => message === 'How would you like to launch Pi?' ? (console.log('Inquirer profiles'), '__CUSTOM__') : 'new';
      export const checkbox = async ({choices}) => { console.log('Inquirer resources'); return choices.map(({value}) => value); };
      export const confirm = async () => false;
      export const input = async () => '';`);
    return nextResolve(specifier, context);
  },
}); */

if (process.env.TUI_TEST_KEY) {
  console.log("TUI imported");
  const { default: blessed } = await import("blessed");
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode(raw) { this.isRaw = raw; } });
  const output = Object.assign(new PassThrough(), { isTTY: true, columns: 150, rows: 45 });
  output.resume();
  Object.defineProperty(process.stdin, "isTTY", { value: true });
  Object.defineProperty(process.stdout, "isTTY", { value: true });
  const originalScreen = blessed.screen;
  blessed.screen = (options) => {
    const screen = originalScreen({ ...options, input, output, terminal: "xterm-256color" });
    const destroy = screen.destroy.bind(screen);
    screen.destroy = () => {
      destroy();
      if (input.isRaw) throw new Error("Blessed left the terminal in raw mode");
      console.log("TUI destroyed");
    };
    setImmediate(() => {
      const action = process.env.TUI_TEST_KEY;
      if (action === "enter" || action === "quit") {
        input.write(action === "enter" ? "\r" : "q");
        return;
      }
      for (let index = 0; index < 3; index++) input.write("\t");
      input.write(" "); // Toggle In-memory, unless CLI-locked.
      input.write("\x1b[B");
      input.write("\x1b[B");
      input.write(" "); // Open name editor, unless CLI-locked.
      setImmediate(() => {
        if (action === "options") {
          input.write("Scratch session");
          input.write("\r");
        }
        input.write("\x1b[B");
        input.write("\x1b[B");
        input.write(" "); // Toggle tool search, unless CLI-locked.
        input.write("\r");
      });
    });
    return screen;
  };
}
