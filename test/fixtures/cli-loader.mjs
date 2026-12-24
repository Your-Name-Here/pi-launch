import { join } from "node:path";

const fake = (source) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
export async function resolve(specifier, context, nextResolve) {
  if (!context.parentURL?.endsWith("/dist/cli.js")) return nextResolve(specifier, context);
  if (process.env.PI_LAUNCH_TEST_ROOT) {
    const fixture = process.env.PI_LAUNCH_TEST_ROOT;
    const configPath = process.env.PI_LAUNCH_CONFIG;
    if (specifier === "./config.js") return fake(`import { readFileSync } from 'node:fs'; export const getUserConfigPath=()=>${JSON.stringify(configPath)}; export const loadConfigWithSource=()=>{let c={};try{c=JSON.parse(readFileSync(${JSON.stringify(configPath)},'utf8'))}catch{};return {config:{autoUpdate:false,protectedExtensions:Array.isArray(c.protectedExtensions)?c.protectedExtensions:[],theme:typeof c.theme==='string'?c.theme:'default',profiles:c.profiles&&typeof c.profiles==='object'?c.profiles:{}},source:'local',sourcePath:${JSON.stringify(configPath)}}}; export const loadConfig=()=>loadConfigWithSource().config; export const saveConfig=()=>{};`);
    if (specifier === "./discovery.js") {
      if (process.env.PI_LAUNCH_DISCOVERY_FAILURE) return fake("export const resolveAgentDirectory=(override)=>override||'.'; export const resolvePiInstallation=()=>({cliPath:'',installRoot:''}); export const discoverResources=async()=>{throw new Error('fixture discovery failed')};");
      const paths = {
        codex: join(fixture, "extensions/codex-usage.ts"), jev: join(fixture, "extensions/jev-router.ts"),
        plan: join(fixture, "extensions/plan-mode.ts"), subs: join(fixture, "extensions/pi-subagents.ts"),
        skill: join(fixture, "skills/align-docs/SKILL.md"), prompt: join(fixture, "prompts/plan-goal.md"),
      };
      return fake(`export const resolveAgentDirectory=(override)=>override||${JSON.stringify(fixture)}; export const resolvePiInstallation=()=>({cliPath:${JSON.stringify(join(fixture, "basic-fake-pi.mjs"))},installRoot:${JSON.stringify(fixture)}}); const r=(identifier,path)=>({identifier,displayName:identifier,source:'fixture',scope:'test',origin:'top-level',path,enabled:true}); export const discoverResources=async()=>({extensions:[r('codex-usage',${JSON.stringify(paths.codex)}),r('jev-router',${JSON.stringify(paths.jev)}),r('plan-mode',${JSON.stringify(paths.plan)}),r('pi-subagents',${JSON.stringify(paths.subs)})],skills:[r('align-docs/SKILL.md',${JSON.stringify(paths.skill)})],prompts:[r('plan-goal',${JSON.stringify(paths.prompt)})],builtinMcpEnabled:true,builtinToolSearchEnabled:true,builtinCodemodeEnabled:true});`);
    }
    if (specifier === "./update-check.js") return fake("export const checkForPiUpdate=()=>false;");
  }
  if (process.env.TUI_TEST_ROOT) {
    const fixture = process.env.TUI_TEST_ROOT;
    if (specifier === "./update-check.js") return fake("export const checkForPiUpdate=()=>false;");
    if (specifier === "./config.js") return fake(`export const loadConfigWithSource=()=>({source:'built-in',config:{protectedExtensions:['locked'],theme:'default',profiles:{work:{extensions:[]},legacy:{extensions:[],disabledMcp:['postgres']}}}}); export const getUserConfigPath=()=>''; export const loadConfig=()=>loadConfigWithSource().config; export const saveConfig=()=>{};`);
    if (specifier === "./discovery.js") {
      const resource = (identifier, path) => ({ identifier, path, enabled: true, source: "local", scope: "user", origin: "top-level" });
      const installed = { cliPath: join(fixture, "fake-pi.mjs"), installRoot: fixture };
      const resources = { extensions: [resource("locked", "/extensions/locked.ts")], skills: [resource("skill", "/skills/skill.md")], prompts: [resource("prompt", "/prompts/prompt.md")], builtinMcpEnabled: !process.env.TUI_TEST_MCP_DISABLED, builtinToolSearchEnabled: true, builtinCodemodeEnabled: true };
      return fake(`export const resolveAgentDirectory=(override)=>override||${JSON.stringify(fixture)}; export const resolvePiInstallation=()=>(${JSON.stringify(installed)}); export const discoverResources=async(_cwd,agentDir,projectTrust)=>{if(!process.env.TUI_TEST_KEY)console.log('Discovery: '+JSON.stringify({agentDir,projectTrust}));return ${JSON.stringify(resources)}};`);
    }
    if (specifier === "@inquirer/prompts") return fake(`const o=JSON.parse(process.env.TUI_TEST_INQUIRER_OPTIONS||'{}'); let sessionInputs=[...(o.sessionInputs||[])]; const cancel=(point)=>{if(o.cancelAt===point)throw new Error('cancelled')}; export const select=async({message})=>{if(message==='How would you like to launch Pi?'){console.log('Inquirer profiles');return process.env.TUI_TEST_LAUNCH_CHOICE||'__CUSTOM__'} cancel('mode'); return o.mode||'new'}; export const checkbox=async({choices})=>{console.log('Inquirer resources');return choices.map(({value})=>value)}; export const confirm=async({message})=>{const point=message.startsWith('Use an in-memory')?'inMemory':message.startsWith('Enable tool search')?'toolSearch':'codemode'; cancel(point); return point==='inMemory'?!!o.inMemory:point==='toolSearch'?!!o.toolSearch:!!o.codemode}; export const input=async({message})=>{const point=message.startsWith('Existing')?'session':'name'; cancel(point); return point==='session'?(sessionInputs.shift()??o.session??''):(o.name||'')};`);
  }
  return nextResolve(specifier, context);
}
