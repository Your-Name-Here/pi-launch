import { register } from "node:module";
import { join } from "node:path";

const fixture = process.env.PI_LAUNCH_TEST_ROOT;
const configPath = process.env.PI_LAUNCH_CONFIG;
register("./cli-loader.mjs", { parentURL: import.meta.url });
const fake = (source) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
const configSource = `
  import { readFileSync } from 'node:fs';
  export const getUserConfigPath = () => ${JSON.stringify(configPath)};
  export const loadConfigWithSource = () => {
    const path = ${JSON.stringify(configPath)};
    let config = {};
    try { config = JSON.parse(readFileSync(path, 'utf8')); } catch {}
    return { config: { autoUpdate: false, protectedExtensions: Array.isArray(config.protectedExtensions) ? config.protectedExtensions : [], theme: typeof config.theme === 'string' ? config.theme : 'default', profiles: config.profiles && typeof config.profiles === 'object' ? config.profiles : {} }, source: 'local', sourcePath: path };
  };
  export const loadConfig = () => loadConfigWithSource().config;
  export const saveConfig = (config) => { throw new Error('saveConfig is not used by this fixture'); };
`;
const discoverySource = `
  export const resolveAgentDirectory = (override) => override || ${JSON.stringify(fixture)};
  export const resolvePiInstallation = () => ({ cliPath: ${JSON.stringify(join(fixture, "basic-fake-pi.mjs"))}, installRoot: ${JSON.stringify(fixture)} });
  const resource = (identifier, path) => ({ identifier, displayName: identifier, source: 'fixture', scope: 'test', origin: 'top-level', path, enabled: true });
  export const discoverResources = async () => ({
    extensions: [resource('codex-usage', ${JSON.stringify(join(fixture, "extensions/codex-usage.ts"))}), resource('jev-router', ${JSON.stringify(join(fixture, "extensions/jev-router.ts"))}), resource('plan-mode', ${JSON.stringify(join(fixture, "extensions/plan-mode.ts"))}), resource('pi-subagents', ${JSON.stringify(join(fixture, "extensions/pi-subagents.ts"))})],
    skills: [resource('align-docs/SKILL.md', ${JSON.stringify(join(fixture, "skills/align-docs/SKILL.md"))})],
    prompts: [resource('plan-goal', ${JSON.stringify(join(fixture, "prompts/plan-goal.md"))})],
    builtinMcpEnabled: true, builtinToolSearchEnabled: true, builtinCodemodeEnabled: true,
  });
`;
/*
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!context.parentURL?.endsWith("/dist/cli.js")) return nextResolve(specifier, context);
    if (specifier === "./config.js") return fake(configSource);
    if (specifier === "./discovery.js") return fake(discoverySource);
    if (specifier === "./update-check.js") return fake("export const checkForPiUpdate = () => false;");
    return nextResolve(specifier, context);
  },
});
*/
