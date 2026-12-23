import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import test from "node:test";
import blessed from "blessed";
import { runSessionBuilder } from "../dist/tui.js";

function fakeTerminal(t) {
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode(raw) { this.isRaw = raw; } });
  const output = Object.assign(new PassThrough(), { isTTY: true, columns: 150, rows: 45 });
  output.resume();
  const originalScreen = blessed.screen;
  let screen;
  blessed.screen = (options) => screen = originalScreen({ ...options, input, output, terminal: "xterm-256color" });
  t.after(() => {
    if (!screen?.destroyed) screen?.destroy();
    blessed.screen = originalScreen;
  });
  return { input, get screen() { return screen; } };
}

const resource = (identifier, path = `/${identifier}`, packageRoot) => ({
  identifier, path, source: packageRoot ?? "local", enabled: true, scope: "user",
  origin: packageRoot ? "package" : "top-level", packageRoot,
});
const cells = (screen) => screen.lines.map((row) => row.map((cell) => cell[1]).join(""));

test("checkbox colors follow cursor, panel focus, and enabled state in rendered cells", async (t) => {
  const terminal = fakeTerminal(t);
  const { input } = terminal;
  const result = runSessionBuilder({
    extensions: [resource("plan-mode"), resource("todo")],
    skills: [resource("skill-plan"), resource("skill-todo")],
    prompts: [resource("prompt-plan")],
  }, []);
  const { screen } = terminal;

  function color(name, bullet, offset = 0) {
    for (const [rowIndex, row] of cells(screen).entries()) {
      const at = row.indexOf(`${bullet} ${name} `);
      if (at >= 0) {
        const attr = screen.lines[rowIndex][at + offset][0];
        return [attr >> 9 & 511, attr & 511];
      }
    }
    assert.fail(`Missing row for ${name}`);
  }

  const cursor = [0, 6];
  const enabled = [2, 511];
  const disabled = [7, 511];
  const muted = [250, 511];
  assert.match(cells(screen).join("\n"), /Compose a clean, isolated Pi session/);
  assert.deepEqual(color("plan-mode", "●"), cursor, "initial focused row");
  input.write("\x1b[B");
  assert.deepEqual(color("plan-mode", "●"), enabled, "previous cursor row restores green");
  assert.deepEqual(color("todo", "●"), cursor, "cursor follows Down");
  input.write("\t");
  assert.deepEqual(color("todo", "●"), enabled, "Tab restores green in extensions");
  assert.deepEqual(color("skill-plan", "●"), cursor, "Tab highlights skills");
  input.write(" ");
  input.write("\x1b[B");
  assert.deepEqual(color("skill-plan", "○"), disabled, "disabled bullet is white");
  assert.deepEqual(color("skill-plan", "○", 2), muted, "disabled name retains its gray");
  assert.deepEqual(color("skill-todo", "●"), cursor, "cursor follows Down in skills");
  input.write("\t");
  assert.deepEqual(color("skill-todo", "●"), enabled, "Tab restores green in skills");
  assert.deepEqual(color("skill-plan", "○"), disabled, "disabled bullet stays white after Tab");
  assert.deepEqual(color("prompt-plan", "●"), cursor);
  input.write("\t");
  assert.deepEqual(color("prompt-plan", "●"), enabled);
  assert.deepEqual(color("todo", "●"), enabled, "no resource cursor is painted while launch options have focus");
  input.write("\t");
  assert.deepEqual(color("plan-mode", "●"), enabled, "extensions remembers the Down cursor after wrapping");
  assert.deepEqual(color("todo", "●"), cursor);
  input.write("\r");
  assert.deepEqual(await result, { extensions: ["/plan-mode", "/todo"], skills: ["/skill-todo"], prompts: ["/prompt-plan"], piArgs: [] });
  assert.equal(screen.destroyed, true);
  assert.equal(input.isRaw, false);
});

test("protected extensions are locked; package filters and duplicate names use resource paths", async (t) => {
  const terminal = fakeTerminal(t);
  const { input } = terminal;
  const result = runSessionBuilder({
    extensions: [resource("locked"), resource("duplicate", "/ext-a", "/pkg-a"), resource("duplicate", "/ext-b", "/pkg-b")],
    skills: [resource("package-skill", "/skill-a", "/pkg-a"), resource("package-skill", "/skill-b", "/pkg-b")],
    prompts: [],
  }, ["locked"]);
  input.write(" "); // The protected row cannot be disabled.
  input.write("\x1b[B");
  input.write(" "); // Disable only the first duplicate and its associated skill.
  const text = cells(terminal.screen).join("\n");
  assert.doesNotMatch(text, /package-skill  \/pkg-a/);
  assert.match(text, /package-skill  \/pkg-b/);
  assert.match(text, /2 extensions  ·  1 skills  ·  0 prompts/);
  assert.match(text, /LAUNCH OPTIONS/);
  assert.doesNotMatch(text, /MCP SERVERS/);
  input.write("\r");
  assert.deepEqual(await result, { extensions: ["/locked", "/ext-b"], skills: ["/skill-b"], prompts: [], piArgs: [] });
});

test("launch options edit name and existing ID, distinguish text save from launch, and enable tool search", async (t) => {
  const terminal = fakeTerminal(t);
  const { input } = terminal;
  const result = runSessionBuilder({ extensions: [], skills: [], prompts: [], builtinToolSearchEnabled: true }, []);
  for (let i = 0; i < 3; i++) input.write("\t");
  assert.match(cells(terminal.screen).join("\n"), /In-memory session: off/);
  input.write("\x1b[B");
  for (let i = 0; i < 3; i++) input.write(" "); // New → Continue → Pick → Open.
  input.write("\r"); // Missing ID keeps the dashboard open and focuses its row.
  assert.match(cells(terminal.screen).join("\n"), /Enter an existing session ID/);
  input.write(" ");
  await new Promise((resolve) => setImmediate(resolve));
  input.write("abcd");
  input.write("\r");
  assert.equal(terminal.screen.destroyed, undefined);
  input.write("\x1b[A");
  input.write(" ");
  await new Promise((resolve) => setImmediate(resolve));
  input.write("My session name");
  input.write("\r");
  input.write("\x1b[B");
  input.write("\x1b[B");
  input.write(" ");
  input.write("\r");
  assert.deepEqual((await result).piArgs, ["--session", "abcd", "--name", "My session name", "--tools", "+tool_search"]);
});

test("In-memory is a separate toggle and restores the selected session mode when turned off", async (t) => {
  const terminal = fakeTerminal(t);
  const { input } = terminal;
  const result = runSessionBuilder({ extensions: [], skills: [], prompts: [] }, []);
  for (let i = 0; i < 3; i++) input.write("\t");
  input.write("\x1b[B");
  input.write(" "); // Select Continue latest.
  input.write("\x1b[A");
  input.write(" ");
  assert.match(cells(terminal.screen).join("\n"), /In-memory session: on/);
  assert.doesNotMatch(cells(terminal.screen).join("\n"), /Continue latest/);
  input.write(" ");
  assert.match(cells(terminal.screen).join("\n"), /Continue latest/);
  input.write("\r");
  assert.deepEqual((await result).piArgs, ["--continue"]);
});

test("Ctrl+C cancels and restores raw mode", async (t) => {
  const terminal = fakeTerminal(t);
  const result = runSessionBuilder({ extensions: [], skills: [], prompts: [] }, []);
  terminal.input.write("\x03");
  assert.equal(await result, undefined);
  assert.equal(terminal.screen.destroyed, true);
  assert.equal(terminal.input.isRaw, false);
});
