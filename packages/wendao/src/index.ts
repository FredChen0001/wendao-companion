import type { Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools';
import { ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools';
import type {Agent} from '@deepseek-ai/dsh-agent';
import { z } from 'zod';
import { isAbsolute, join } from 'node:path';
import { queryRequest, schemaRequest, searchRequest } from './contracts.ts';
import { atomicWrite, WendaoError } from './util.ts';
import { Registry } from './knowledge/registry.ts';
import { QueryRunner } from './knowledge/runner.ts';
import { PackManager, type TrustedKey } from './knowledge/packs.ts';
import { KnowledgeService } from './knowledge/service.ts';
import { PlayerStore, playerRequest } from './player/store.ts';

import { PortableLibrary } from './knowledge/portable.ts';

import packageInfo from '../package.json' with { type: 'json' };

import { publisherKey } from './knowledge/publisher-key.ts';
import { existsSync, readFileSync } from 'node:fs';
import { Updates } from './knowledge/updates.ts';
import { localUpgrade, runtimeReceipt, upgradeRequest } from './local-upgrade.ts';
import {tradeManifestDate, freshness} from "./trade-catalog.ts";
import {gameRules,gameTools,type GameTool} from './game-tools.ts';
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands';
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import type {} from '@deepseek-ai/dsh-typert-registry';
import { browserStatus } from './browser-status.ts';
import { checkReleases, lastSuccessfulCheck, releaseCheckDescription } from './release-check.ts';
import { registerSuggestions } from './suggestions.ts';
import { uiRemote } from './ui-remote.ts';
import type {ToolCallId} from '@deepseek-ai/dsh-llm';
import {workspaceOf} from './workspace.ts';
import {randomUUID} from 'node:crypto';
export const name = 'wendao-companion';
export const inject = ['tools', 'subprocess', 'agents', 'systemPrompt', 'workspaceRegistry','commands'];
export interface Config {
  updateSite:string; updatePublicKey:string; promptLocale:'zh-CN'|'en';
  dataDirectory: string; queryNode: string; trustedKeys: TrustedKey[]; queryTimeoutMs: number;
  historyDays: number;
}
export const Config: Schema<Config> = Schema.object({
  updateSite: Schema.string().default(''), updatePublicKey: Schema.string().default(publisherKey), promptLocale: Schema.union(['zh-CN','en']).default('zh-CN'),
  dataDirectory: Schema.string().default('').description('兼容旧配置。问道数据保存在所选工作区的 .wendao/data 目录'),
  queryNode: Schema.string().default('').description('查询进程 Node 路径；留空使用宿主运行时，要求 SQLite authorizer'),
  trustedKeys: Schema.array(Schema.object({ id: Schema.string().required(), pem: Schema.string().required() })).default([]),
  queryTimeoutMs: Schema.number().min(100).max(120000).step(1).default(3000),
  historyDays: Schema.number().min(1).max(3650).step(1).default(180),
});

const packRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({ action: z.literal('mount'), path: z.string().min(1) }),
  z.object({ action: z.literal('inspect'), path: z.string().min(1) }),
  z.object({ action: z.literal('install'), path: z.string().min(1), activate: z.boolean().default(true) }),
  z.object({ action: z.literal('activate'), release_id: z.string() }),
  z.object({ action: z.literal('rollback') }),
]);
/** Native DSH plugin; domain services do not launch another model or desktop runtime. */
export function apply(ctx: Context, config: Config): void {
  void tradeManifestDate().then(date => {
    const {warning} = freshness(date);
    if (warning) ctx.logger.warn(warning);
  }).catch(error => ctx.logger.warn('交易数据清单读取失败：' + String(error)));
  ctx.inject(['sessionProjections', 'tools', 'workspaceRegistry', 'agents'], registerSuggestions);
  const runner = new QueryRunner(ctx, config.queryNode, config.queryTimeoutMs);
  function openWorkspace(path: string) {
    const root = join(path, '.wendao', 'data');
    const registry = new Registry(join(root, 'knowledge'));
    const player = new PlayerStore(join(root, 'player'), config.historyDays);
    const portable = new PortableLibrary(registry, runner);
    const updates = new Updates(ctx, registry, portable, config.updateSite, config.updatePublicKey, config.promptLocale, () => player.context());
    const knowledge = new KnowledgeService(registry, runner, () => player.context());
    const packs = new PackManager(registry, runner, config.trustedKeys);
    const game = gameTools(ctx, updates, portable, knowledge, path);
    return {root, path, registry, player, portable, updates, knowledge, packs, game};
  }
  type Services = ReturnType<typeof openWorkspace>;
  const workspaces = new Map<string, Services>();
  function scope(agent?: Agent) {
    const w = workspaceOf(ctx,agent);
    if (!w) return;
    let services = workspaces.get(w.path);
    if (!services) {
      services = openWorkspace(w.path);
      workspaces.set(w.path, services);
    }
    return services;
  }
  const sections = new Map<Agent, () => void>();
  function registerPrompt(agent: Agent) {
    if (agent.session.header.origin === 'subagent') return;
    sections.set(agent, agent.ctx.systemPrompt.section({name:'wendao:system', order:60, interpolate:false,
      text: () => scope(agent)?.updates.prompt(agent) ?? ''}));
  }
  ctx.on('agent/created', ({agent}) => { registerPrompt(agent); return undefined; });
  for (const agent of ctx.agents.list()) registerPrompt(agent);
  const lifetime = new AbortController(); const operations = new Set<Promise<unknown>>();
  function register(toolName: string, description: string, input: z.ZodType, handler: (args: unknown, execution: ToolRunContext, services: Services) => unknown | Promise<unknown>) {
    const definition: ToolDefinition = {
      name: toolName, description,
      parameters: { ...z.toJSONSchema(input), type: 'object' } as ToolDefinition['parameters'],
      output: { schema: {}, render: (_args, value) => {
        // The Desktop command consumes the full geometry. Keep the chat transcript compact.
        if (toolName === 'build_passive_tree_tool' && value && typeof value === 'object' && 'tree' in value) {
          const {tree, ...summary} = value as {tree: {version: string; counts: unknown}; slot: number; revision: string};
          return [{type:'text', text:JSON.stringify({...summary, tree_version:tree.version, counts:tree.counts, show_tree:true})}];
        }
        return [{type:'text', text:JSON.stringify(value)}];
      } },
      async execute(raw, execution) {
        let args: unknown;
        try { args = input.parse(raw); } catch (e) { throw new ToolArgsError([e instanceof Error ? e.message : String(e)]); }
        const signal = AbortSignal.any([execution.signal, lifetime.signal]); signal.throwIfAborted();
        const services = scope(execution.agent);
        if (!services) throw new ToolContextUnavailableError('请选择已绑定的 DSH 工作区');
        const operation = Promise.resolve().then(() => handler(args, { ...execution, signal }, services)); operations.add(operation);
        try { return JSON.parse(JSON.stringify(await operation)); }
        finally { operations.delete(operation); }
      },
      presentCall: args => ({ card: 'generic', title: toolName, kind: 'other', rawInput: args as never }),
    };
    ctx.tools.register(definition);
  }
  for(const key of Object.keys(gameRules) as GameTool[]){
    const [description,schema]=gameRules[key];
    register(key,description,schema,(args,e,{game})=>game.execute(key,args,e.agent,e.signal));
  }
  async function workspaceAction({agent, rawInput, signal}: Pick<CommandInvocation, 'agent' | 'rawInput' | 'signal'>): Promise<CommandResult> {
    const request=z.object({name:z.string(),args:z.record(z.string(),z.json()),workspace_id:z.string().optional()}).parse(JSON.parse(rawInput));
    if (request.name === 'chat_context' || request.name === 'set_chat_style') {
      const w = workspaceOf(ctx, agent);
      const saving = request.name === 'set_chat_style';
      if (!w || ((saving || request.workspace_id !== undefined) && w.id !== request.workspace_id))
        return {kind:'error',text:'会话所属工作区已改变，请重新选择工作区'};
      const root = join(w.path, '.wendao', 'data');
      const file = join(root, 'chat-style.json');
      const styles = z.enum(['custom', 'dsh']);
      let style: z.infer<typeof styles> = 'custom';
      if (saving) {
        style = styles.parse(request.args.style);
        await atomicWrite(file, JSON.stringify({style}) + '\n');
      } else if (existsSync(file)) {
        style = styles.parse(JSON.parse(readFileSync(file, 'utf8')).style);
      }
      const services = workspaces.get(w.path);
      const enabled = (
        existsSync(file) || !!services?.portable.active() || !!services?.registry.activeId() ||
        ['upgrades', 'knowledge/update-releases', 'builds/builds.sqlite'].some(file => existsSync(join(root, file)))
      );
      return {kind:'success',text:JSON.stringify({workspace: w.id, enabled, style})};
    }
    if (request.name === 'workspaces') return {kind:'success', text:JSON.stringify(ctx.workspaceRegistry.list().map(({id,path,title,sessionIds}) => ({id,path,title,sessionIds})))};
    if (request.workspace_id && workspaceOf(ctx,agent)?.id !== request.workspace_id)
      return {kind:'error',text:'会话所属工作区已改变，请重新选择工作区'};
    if(!Object.hasOwn(gameRules,request.name)&&!['wendao_status','wendao_data_packs'].includes(request.name))return {kind:'error',text:'Unknown workspace action'};
    const batch=await ctx.tools.execute({agent,signal,calls:[{type:'tool-call',id:randomUUID() as ToolCallId,name:request.name,arguments:JSON.stringify(request.args)}]});
    const result=batch.results[0]?.result;
    if(!result||result.isError)return {kind:'error',text:result?.error.message??'No result'};
    return {kind:'success',text:JSON.stringify(result.value)};
  }
  ctx.commands.register({name:'wendao', description:'问道工作区操作', recordInput:false, handler:workspaceAction});
  ctx.inject(['typert'], scope => {
    class WendaoUi extends TypertRemoteService {
      constructor(ctx: Context) { super(ctx, 'wendaoUi'); }
      async execute(agent: Agent, request: string, signal: AbortSignal): Promise<string> {
        const result = await workspaceAction({agent, rawInput: request, signal});
        if (result.kind === 'error') throw new Error(result.text);
        return result.text ?? '{}';
      }
    }
    scope.plugin(WendaoUi);
    scope.typert.register({
      package: uiRemote.package, face: 'host', schemas: [],
      model: { services: [], events: [], objects: [] }, invocations: uiRemote.descriptors,
    });
  });
  register('wendao_data_schema', 'Discover offline PoE datasets and their schema. Omit datasets for the catalog; specify IDs for columns, keys, relations and SQL examples. Never assume an unavailable realm/patch is covered. Select a player context when multiple contexts are installed.', schemaRequest, (raw,e, {updates,portable,knowledge}) => {
    const args = schemaRequest.parse(raw);
    const snapshot = args.snapshot_id ?? updates.pinned(e.agent)?.snapshot ?? portable.active();
    if (snapshot?.startsWith('zip1.')) {
      if (args.context) throw new WendaoError('CONTEXT_NOT_COVERED','Platform exports retain per-dataset versions; omit context and inspect source metadata.');
      return portable.schema(snapshot,args.datasets);
    }
    return knowledge.schema(args);
  });
  register('wendao_data_query', 'Run one read-only SELECT or WITH SQL against the snapshot returned by schema/search. Always qualify alias.table. datasets selects up to 8 public databases. Private player history is not accessible. New datasets require no new tools. Discover community characters on the poe.ninja PoE1 Builds website. Use a local builds dataset only for explicit requests about archived local samples.', queryRequest, (raw, e, {portable,knowledge}) => {
    const args = queryRequest.parse(raw);
    return args.snapshot_id.startsWith('zip1.') ? portable.query(args,e.signal) : knowledge.query(args,e.signal);
  });
  register('wendao_data_search', 'Search installed offline game knowledge by Chinese/English name, alias or description. Results identify records and keys; query them with the same snapshot for full evidence. No online game lookup.', searchRequest, (raw, e, {updates,portable,knowledge}) => {
    const args = searchRequest.parse(raw);
    const snapshot = args.snapshot_id ?? updates.pinned(e.agent)?.snapshot ?? portable.active();
    return snapshot?.startsWith('zip1.') ? portable.search(snapshot,args,e.signal) : knowledge.search(args,e.signal);
  });
  register('wendao_data_packs', 'Mount an extracted platform ZIP directory with action mount and its absolute path. Inspect/import a signed .wdpack, list releases, activate or roll back. Import only the local file the user selected. Publisher keys are configured by the user; no unsigned bypass.', packRequest, async (raw, e, {updates,packs,registry}) => {
    const args = packRequest.parse(raw);
    if (args.action === 'mount') {
      const w=updates.workspace(e.agent);
      if(!w) throw new ToolContextUnavailableError('Bind a Desktop workspace in a main session first');
      return updates.bind(w,args.path,e.signal);
    }
    if (args.action === 'list') return updates.packStatus(e.agent);
    if (args.action === 'activate') { registry.activate(args.release_id); return registry.list(); }
    if (args.action === 'rollback') return { restored: registry.rollback(), ...registry.list() };
    if (!isAbsolute(args.path)) throw new WendaoError('QUERY_INVALID', 'Use an absolute local pack path');
    return args.action === 'inspect' ? packs.inspect(args.path, e.signal) : packs.install(args.path, args.activate, e.signal);
  });
  register('wendao_player', 'Manage local player characters, select the game context, record evidence-backed snapshots, inspect history or compare snapshots. Record only observed/provided fields; missing information stays unknown. Forget requires explicit user intent and confirm=true.', playerRequest, (args, _e, {player}) => player.run(args));
  register('wendao_upgrade','Upgrade Wendao from a user-selected local download folder or ZIP in this Desktop workspace. Read the installed dist/UPGRADE.md for the workflow. Use plan then prepare, let plugin_manager install the staged plugin, then complete to mount and verify. For a Windows kit, finish browser_setup in the same installation request: reuse a working provider, enable a disabled one, or run if_missing through plugin_manager, then verify visible navigation and a page snapshot. current/verified describes the main kit. Use status to resume after restart and recover to restore the previous binding. Set accept_partial only after the user chooses the reduced dataset.',upgradeRequest,
    (raw,e,s) => localUpgrade(ctx,s.updates,e.agent,upgradeRequest.parse(raw),e.signal,s.path));
  function engineStatus(){
    try{
      const receipt=runtimeReceipt();
      const info=JSON.parse(readFileSync(join(receipt.engine,'engine.json'),'utf8'));
      return {path:receipt.engine,commit:info.commit};
    }catch{return null;}
  }
  register('wendao_check_updates', releaseCheckDescription, z.object({}).strict(), (_,e,{registry,updates}) =>
    checkReleases(registry.db, packageInfo.version, updates.packStatus(e.agent).active_release_id, e.signal));
  register('wendao_status', 'Read the workspace, installed offline releases, last successful update-check time, selected player, PoB engine and session browser capabilities. Use wendao_check_updates to request fresh release information.', z.object({}).strict(), (_,e,{root,path,updates,portable,player,registry}) => {
    const engine = engineStatus();
    const packs = updates.packStatus(e.agent);
    const jewels = portable.timeless(packs.active_portable_snapshot ?? undefined);
    return {
      workspace_path:path, data_directory:root, version: packageInfo.version, pob_engine: engine, browser:browserStatus(ctx,e.agent), platform: process.platform, node: process.version,
      last_successful_update_check_at: lastSuccessfulCheck(registry.db),
      timeless: {
        status: !jewels ? 'missing' : jewels.commit === engine?.commit ? 'ready' : 'engine_mismatch',
        data_commit: jewels?.commit ?? null, tables: Object.keys(jewels?.tables ?? {}),
      },
      updates: updates.status(updates.workspace(e.agent)), packs, active_portable_snapshot: packs.active_portable_snapshot,
      player: player.current() ?? null,
      capabilities: { offline_sql: true, offline_search: true },
    };
  });
  ctx.on('agent/disposed', ({agent}) => { sections.delete(agent); });
  ctx.effect(() => async () => {
    lifetime.abort(new Error('Wendao plugin unloaded'));
    for (const off of sections.values()) off();
    await runner.close();
    await Promise.allSettled([...operations]);
    for (const s of workspaces.values()) { s.updates.close(); s.player.close(); s.registry.close(); }
  });
}
