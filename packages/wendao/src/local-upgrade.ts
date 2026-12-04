import type { Context } from '@deepseek-ai/cordis';
import { browserStatus } from './browser-status.ts';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import packageInfo from '../package.json' with { type: 'json' };
import type { Updates } from './knowledge/updates.ts';

export function runtimeReceipt() {
  const base = join(process.env.LOCALAPPDATA || '', 'WendaoCompanion');
  const versioned = join(base,'versions',packageInfo.version,'setup.json');
  return z.object({ engine:z.string(), python:z.string() }).parse(JSON.parse(readFileSync(
    existsSync(versioned) ? versioned : join(base,'setup.json'), 'utf8')));
}

export const upgradeRequest = z.object({
  action:z.enum(['plan','prepare','status','complete','recover']),
  source:z.string().optional(), dsh_version:z.string().optional(),
  kit:z.string().optional(), data:z.string().optional(), sha256:z.string().regex(/^[a-f0-9]{64}$/i).optional(), accept_partial:z.boolean().default(false),
});

export async function localUpgrade(ctx:Context, updates:Updates, agent:Agent | undefined,
  input:z.infer<typeof upgradeRequest>, signal:AbortSignal, workspacePath:string) {
  if (process.platform !== 'win32') throw Error('本地套件升级需要 Windows Desktop');
  const workspace=updates.workspace(agent);
  if (!workspace) throw Error('请在原工作区的主会话升级');
  const runtime=runtimeReceipt();
  const script=fileURLToPath(new URL('./setup.py',import.meta.url));
  async function invoke(action:string, transaction?:string) {
    const active=updates.active(workspace!);
    const args=[runtime.python,'-I','-B',script,action,'--workspace',workspace!,'--workspace-dir',workspacePath,
      '--installed-version',packageInfo.version,'--engine',runtime.engine];
    if (transaction) args.push('--transaction',transaction);
    if (active) args.push('--root',active.root,'--snapshot',active.snapshot);
    const prompt=updates.status(workspace).system_prompt_source;
    if (prompt) args.push('--prompt-source',prompt);
    if (action==='prepare' || action==='plan') {
      if (!input.source || !isAbsolute(input.source) || !input.dsh_version)
        throw Error('请提供用户指定的下载目录或 ZIP 的绝对路径，以及当前 Desktop 的实测版本');
      args.push('--source',input.source,'--dsh',input.dsh_version);
      if (input.kit) args.push('--kit',input.kit);
      if (input.data) args.push('--data',input.data);
      if (input.sha256) args.push('--sha256',input.sha256);
      if (input.accept_partial) args.push('--accept-partial');
    }
    const child=ctx.subprocess.spawn({argv:args,cwd:dirname(script),signal,graceMs:500,
      stdio:{stdin:'ignore',stdout:{maxBytes:512*1024},stderr:{maxBytes:8192}}});
    const exit=await child.done;
    signal.throwIfAborted();
    const out=child.collected.stdout?.readFrom(0);
    if (exit.exitCode!==0 || !out || out.lossy)
      throw Error(child.collected.stderr?.readFrom(0).text || '升级助手未返回完整记录');
    return JSON.parse(out.text);
  }
  function withBrowserStep(result: Record<string, unknown>, setup: unknown) {
    if (!setup) return result;
    const browser = browserStatus(ctx, agent);
    if (browser.session_tools === 'available') {
      return {...result, browser, next_browser_step:'复用当前会话的导航和页面读取工具，在可见窗口读取一个页面，确认浏览器验收结果。'};
    }
    const coreSettled = result.phase === 'verified' || result.phase === 'current';
    return {...result, ...(coreSettled ? {core_phase:result.phase,phase:'browser_setup_required'} : {}), browser, browser_setup:setup,
      next_browser_step:'本次套件安装还有浏览器步骤：检查提供方，已安装但关闭则启用；缺少时调用 browser_setup.if_missing。启用后用导航和页面快照验收。'};
  }
  if (input.action!=='complete' && input.action!=='recover') {
    const result=await invoke(input.action);
    return withBrowserStep(result, result.browser_setup);
  }
  const state=await invoke('status');
  if (!['prepared','verified'].includes(state.phase) || state.workspace!==workspace || !state.previous) throw Error('没有当前工作区的升级记录');
  if (input.action==='recover') {
    // Do not overwrite an unrelated binding created after the upgrade.
    const active=updates.active(workspace);
    if (active?.snapshot===state.target_snapshot && state.previous.snapshot!==state.target_snapshot) {
      await updates.restoreLocal(workspace,state.target_snapshot,state.previous.snapshot,signal);
    } else if ((active?.snapshot??null)!==state.previous.snapshot) {
      throw Error('工作区已切换其他资料，停止自动恢复');
    }
    if (state.previous.version!==packageInfo.version)
      return {next:'使用当前 Desktop 的 plugin_manager 恢复以前的插件，然后核对版本',previous:state.previous_runtime};
    return invoke('cancel',state.transaction);
  }
  if (state.phase==='verified' && state.target_version!==packageInfo.version) throw Error('当前已加载其他版本，请重新 plan');
  if (state.target_version!==packageInfo.version)
    return {next:'使用当前 Desktop 的 plugin_manager 安装指定 tgz，重新加载后再次调用 complete',plugin:state.plugin};
  const active=updates.active(workspace);
  if (state.phase==='verified' && (active?.snapshot??null)!==state.target_snapshot)
    throw Error('上次升级已完成，活动资料已改变；请重新 plan');
  if ((active?.snapshot??null)!==state.target_snapshot) {
    if (!state.data || (active?.snapshot??null)!==state.previous.snapshot)
      throw Error('当前绑定与升级前记录不符，停止切换');
    await updates.bind(workspace,state.data.directory,signal,active?.prompts.system,
      {before:state.previous.snapshot,after:state.target_snapshot});
  }
  let verified;
  try {
    verified=await invoke('finish',state.transaction);
  } catch (error) {
    if (state.data && state.previous.snapshot!==state.target_snapshot)
      await updates.restoreLocal(workspace,state.target_snapshot,state.previous.snapshot,signal);
    throw error;
  }
  return withBrowserStep({phase:verified.phase,version:packageInfo.version,engine:runtime.engine,updates:updates.status(workspace)}, verified.browser_setup);
}
