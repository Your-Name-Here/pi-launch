import blessed, { type Widgets } from "blessed";
import { dashboardPiArgs, defaultDashboardOptions, SESSION_MODES, type DashboardLocks } from "./launch-options.js";
import { hideResourcesFromDeselectedPackages } from "./resource-filter.js";
import type { CustomSessionSelection, DiscoveredResources } from "./types.js";

type Item = {
  path: string;
  name: string;
  detail: string;
  initial: boolean;
  checked: boolean;
  protected?: boolean;
};

type Panel = {
  title: string;
  box: Widgets.BoxElement;
  list: Widgets.ListElement;
  items: Item[];
  activate?: () => void;
};

type DashboardSelection = CustomSessionSelection & { piArgs: string[] };
const OPTION_ROW = { inMemory: 0, mode: 1, name: 2, session: 3, toolSearch: 4, codemode: 5 };
const escape = (text: string) => blessed.escape(text.replace(/[\x00-\x1f\x7f]/g, " "));

function item(path: string, name: string, detail: string, initial: boolean, locked = false): Item {
  return { path, name: escape(name), detail: escape(detail), initial, checked: initial, protected: locked };
}

function resourceRow(item: Item, highlighted: boolean): string {
  const label = `${item.name}  ${item.detail}`;
  const bullet = item.checked ? "●" : "○";
  if (highlighted) return ` ${bullet} ${label}`;
  // Palette 250 is light gray (#bcbcbc); named gray can be nearly black.
  if (!item.checked) return ` {white-fg}${bullet}{/white-fg} {250-fg}${label}{/250-fg}`;
  return ` {green-fg}${bullet}{/green-fg} ${label}`;
}

const cursorIndex = (list: Widgets.ListElement) => (list as Widgets.ListElement & { selected: number }).selected;
const checkedPaths = (panel: Panel) => panel.items.filter((item) => item.checked).map((item) => item.path);

/** Open the session builder and restore the terminal before returning. */
export async function runSessionBuilder(
  resources: DiscoveredResources,
  protectedExtensions: readonly string[],
  locks: DashboardLocks = {},
): Promise<DashboardSelection | undefined> {
  const extensionItems = resources.extensions.map((ext) => {
    const locked = protectedExtensions.includes(ext.identifier);
    const source = ext.origin === "package" ? ext.source : "local";
    return item(ext.path, ext.identifier, `${source}${locked ? "  (protected)" : ""}`, ext.enabled || locked, locked);
  });
  // Keep selections by path, including while a package's resources are hidden.
  const resourceItems = (entries: DiscoveredResources["skills"]) => new Map(entries.map((resource) => [
    resource.path, item(resource.path, resource.identifier, resource.source, true),
  ]));
  const skillItems = resourceItems(resources.skills);
  const promptItems = resourceItems(resources.prompts);

  // Blessed's Windows default has only eight colors and no alternate buffer.
  // Use VT capabilities for modern Windows terminals when TERM doesn't specify one.
  const terminal = process.platform === "win32" && (!process.env.TERM || process.env.TERM === "windows-ansi")
    ? "xterm-256color" : undefined;
  const screen = blessed.screen({ smartCSR: true, title: "pi-launch session builder", fullUnicode: true, terminal });
  let cancelOnSignal: (() => void) | undefined;
  try {
    return await new Promise<DashboardSelection | undefined>((resolve) => {
      let focusedPanel = 0;
      let options = defaultDashboardOptions(resources.codemodeDefault ?? false, resources.toolSearchDefault ?? false);
      const panels: Panel[] = [];

      function restyleRows(panel: Panel): void {
        // Blessed remembers a cursor in every list, even without focus.
        const cursor = cursorIndex(panel.list);
        const active = panels[focusedPanel] === panel;
        panel.items.forEach((item, index) => {
          panel.list.getItem(index)?.setContent(resourceRow(item, active && index === cursor));
        });
      }

      function updateFocusStyles(): void {
        panels.forEach((panel, index) => {
          const active = focusedPanel === index;
          panel.box.style.border.fg = active ? "yellow" : "blue";
          panel.list.style.selected = active ? { bg: "cyan", fg: "black" } : { fg: "white" };
          restyleRows(panel);
        });
      }

      function updateLabel(panel: Panel): void {
        panel.box.setLabel(` ${panel.title}  ${checkedPaths(panel).length}/${panel.items.length} `);
      }

      function setPanelItems(panel: Panel, items: Item[]): void {
        const previous = panel.items[cursorIndex(panel.list)]?.path;
        panel.items = items;
        panel.list.setItems(items.map((item) => resourceRow(item, false)));
        const next = items.findIndex((item) => item.path === previous);
        panel.list.select(next < 0 ? 0 : next);
        updateLabel(panel);
        restyleRows(panel);
      }

      function makePanel(
        title: string,
        top: number | string,
        left: number | string,
        width: string,
        height: string,
      ): Panel {
        const box = blessed.box({
          parent: screen, top, left, width, height,
          label: ` ${title} `, border: { type: "line" },
          style: { fg: "white", border: { fg: "blue" }, label: { fg: "cyan" } },
        });
        const list = blessed.list({
          parent: box, top: 1, left: 1, right: 1, bottom: 1,
          keys: true, vi: true, mouse: true, tags: true, invertSelected: false,
          style: { fg: "white", selected: { bg: "cyan", fg: "white" }, item: { fg: "white" } },
        });
        const panel: Panel = { title, box, list, items: [] };
        panels.push(panel);
        list.on("select item", () => restyleRows(panel));
        list.on("keypress", (ch, key) => {
          if (ch === " " || key.name === "space") toggleFocused();
        });
        list.on("focus", () => {
          focusedPanel = panels.indexOf(panel);
          updateFocusStyles();
          screen.render();
        });
        return panel;
      }

      blessed.box({
        parent: screen, top: 0, left: 0, width: "100%", height: 3, tags: true,
        content: " {bold}{cyan-fg}π{/cyan-fg} pi-launch  {white-fg}SESSION BUILDER{/white-fg}{/bold}\n {white-fg}Compose a clean, isolated Pi session{/white-fg}",
        style: { bg: "black", fg: "white" },
      });

      const extensions = makePanel("EXTENSIONS", 4, "0", "40%", "63%");
      const skills = makePanel("SKILLS", 4, "40%", "30%", "63%");
      const prompts = makePanel("PROMPT TEMPLATES", 4, "70%", "30%", "63%");
      const launchOptions = makePanel("LAUNCH OPTIONS", "72%", 0, "40%", "22%");
      const preview = blessed.box({
        parent: screen, top: "72%", left: "40%", width: "60%", height: "22%",
        label: " LAUNCH PREVIEW ", border: { type: "line" }, tags: true,
        style: { border: { fg: "green" }, fg: "white" },
      });
      const selectionLine = blessed.text({ parent: preview, top: 1, left: 2, right: 2, height: 2, tags: true, wrap: false });
      blessed.text({
        parent: preview, top: 4, left: 2, right: 2, height: 2, tags: true,
        content: "{white-fg}Resource selections apply only to this session.{/white-fg}",
      });
      const statusLine = blessed.text({ parent: screen, bottom: 1, left: 1, width: "70%", height: 1, tags: true });
      blessed.text({
        parent: screen, bottom: 1, right: 1, width: "30%", height: 1, tags: true, align: "right",
        content: "{white-fg}↑↓ move  Space select  Tab panels  q quit{/white-fg}",
      });

      function refreshDerivedPanels(): void {
        const selected = checkedPaths(extensions);
        const visibleSkills = hideResourcesFromDeselectedPackages(resources.skills, resources.extensions, selected).kept;
        const visiblePrompts = hideResourcesFromDeselectedPackages(resources.prompts, resources.extensions, selected).kept;
        setPanelItems(skills, visibleSkills.map((resource) => skillItems.get(resource.path)!));
        setPanelItems(prompts, visiblePrompts.map((resource) => promptItems.get(resource.path)!));
      }

      function selection(): CustomSessionSelection {
        return {
          extensions: [...new Set(checkedPaths(extensions))],
          skills: checkedPaths(skills),
          prompts: checkedPaths(prompts),
        };
      }

      const toolSearchAvailable = resources.builtinToolSearchEnabled;
      const codemodeAvailable = resources.builtinCodemodeEnabled;
      const modeLabel = () => SESSION_MODES.find((mode) => mode.value === options.mode)!.label;
      const modeSummary = () => locks.mode ? `CLI session: ${escape(locks.mode)}` : options.inMemory ? "In-memory session" : modeLabel();

      function renderOptions(): void {
        const cursor = cursorIndex(launchOptions.list);
        const inMemory = locks.mode ? `${locks.cliInMemory ? "on" : "off"} (CLI)` : options.inMemory ? "on" : "off";
        launchOptions.list.setItems([
          ` In-memory session: ${inMemory}`,
          ` Session: ${options.inMemory ? "—" : modeSummary()}`,
          ` Name: ${locks.name ? `${escape(locks.name)} (CLI)` : escape(options.name) || "(optional)"}`,
          ` Session ID: ${locks.mode || options.inMemory || options.mode !== "open" ? "—" : escape(options.session) || "(required)"}`,
          ` Tool search: ${locks.tools ? `${escape(locks.tools)} (CLI)` : !toolSearchAvailable ? "unavailable" : options.toolSearch ? "on" : "off"}`,
          ` Codemode: ${locks.tools ? `${escape(locks.tools)} (CLI)` : !codemodeAvailable ? "unavailable" : options.codemode ? "on" : "off"}`,
        ]);
        launchOptions.list.select(cursor);
      }

      function editText(label: string, key: "name" | "session"): void {
        const textbox = blessed.textbox({
          parent: screen, top: "center", left: "center", width: "55%", height: 3,
          border: { type: "line" }, label: ` ${label} · Enter save · Esc cancel `,
          value: options[key], style: { fg: "white", bg: "black", border: { fg: "yellow" } },
        });
        textbox.key(["C-c"], () => resolve(undefined));
        textbox.readInput((_error, value) => {
          if (value !== undefined && value !== null) options[key] = value;
          textbox.destroy();
          renderOptions();
          updatePreview();
        });
        screen.render();
      }

      launchOptions.activate = () => {
        switch (cursorIndex(launchOptions.list)) {
          case OPTION_ROW.inMemory:
            if (locks.mode) return;
            options.inMemory = !options.inMemory;
            break;
          case OPTION_ROW.mode:
            if (locks.mode || options.inMemory) return;
            options.mode = SESSION_MODES[(SESSION_MODES.findIndex((mode) => mode.value === options.mode) + 1) % SESSION_MODES.length]!.value;
            break;
          case OPTION_ROW.name:
            if (!locks.name) editText("Session name", "name");
            return;
          case OPTION_ROW.session:
            if (!locks.mode && !options.inMemory && options.mode === "open") editText("Existing session ID", "session");
            return;
          case OPTION_ROW.toolSearch:
            if (locks.tools || !toolSearchAvailable) return;
            options.toolSearch = !options.toolSearch;
            break;
          case OPTION_ROW.codemode:
            if (locks.tools || !codemodeAvailable) return;
            options.codemode = !options.codemode;
            break;
        }
        renderOptions();
        updatePreview();
      };

      function updatePreview(): void {
        const selected = selection();
        const names = extensions.items.filter((item) => item.checked).map((item) => item.name).join(", ");
        const resourceCounts = `${selected.skills.length} skills  ·  ${selected.prompts.length} prompts`;
        const search = options.toolSearch || locks.cliToolSearch ? "  ·  Tool search requested" : "";
        const codemode = options.codemode || locks.cliCodemode ? "  ·  Codemode requested" : "";
        const id = !locks.mode && !options.inMemory && options.mode === "open" && options.session ? `: ${escape(options.session)}` : "";
        const name = locks.name ?? options.name;
        const title = name ? `  ·  Name: ${escape(name)}` : "";
        selectionLine.setContent(`{white-fg}Extensions: ${names || "(none)"}\n${modeSummary()}${id}${search}${codemode}${title}{/white-fg}`);
        statusLine.setContent(`{white-fg}${selected.extensions.length} extensions  ·  ${resourceCounts}  ·  Enter confirm{/white-fg}`);
        screen.render();
      }

      function focusPanel(index: number): void {
        focusedPanel = (index + panels.length) % panels.length;
        panels[focusedPanel]!.list.focus();
        updateFocusStyles();
        screen.render();
      }

      function toggleFocused(): void {
        const panel = panels[focusedPanel]!;
        if (panel.activate) return panel.activate();
        const item = panel.items[cursorIndex(panel.list)];
        if (!item || item.protected) return;
        item.checked = !item.checked;
        updateLabel(panel);
        restyleRows(panel);
        if (panel === extensions) refreshDerivedPanels();
        updatePreview();
      }

      screen.key(["tab"], () => focusPanel(focusedPanel + 1));
      screen.key(["S-tab"], () => focusPanel(focusedPanel - 1));
      screen.key(["r"], () => {
        for (const entry of [...extensionItems, ...skillItems.values(), ...promptItems.values()]) {
          entry.checked = entry.initial;
        }
        options = defaultDashboardOptions(resources.codemodeDefault ?? false, resources.toolSearchDefault ?? false);
        renderOptions();
        refreshDerivedPanels();
        [extensions, skills, prompts].forEach(updateLabel);
        updateFocusStyles();
        updatePreview();
      });
      screen.key(["enter"], () => {
        try {
          resolve({ ...selection(), piArgs: dashboardPiArgs(options, locks, toolSearchAvailable, codemodeAvailable) });
        } catch (error) {
          focusPanel(panels.indexOf(launchOptions));
          launchOptions.list.select(OPTION_ROW.session);
          statusLine.setContent(`{yellow-fg}${escape((error as Error).message)}{/yellow-fg}`);
          screen.render();
        }
      });
      cancelOnSignal = () => resolve(undefined);
      screen.key(["q", "escape", "C-c"], cancelOnSignal);
      process.once("SIGINT", cancelOnSignal);
      process.once("SIGTERM", cancelOnSignal);

      setPanelItems(extensions, extensionItems);
      refreshDerivedPanels();
      renderOptions();
      focusPanel(0);
      updatePreview();
    });
  } finally {
    if (cancelOnSignal) {
      process.removeListener("SIGINT", cancelOnSignal);
      process.removeListener("SIGTERM", cancelOnSignal);
    }
    screen.destroy();
  }
}
