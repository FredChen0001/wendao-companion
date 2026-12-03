import { randomUUID } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { ContentBlock, ToolCallId } from '@deepseek-ai/dsh-llm';
import type {} from '@deepseek-ai/dsh-tools';
import { z } from 'zod';
import { WendaoError } from '../../../src/util.ts';

type Image = Extract<ContentBlock, {type: 'image'}>;
type Method = 'getCapabilities' | 'listApps' | 'findApps' | 'getApp' | 'listWindows' | 'getState' | 'screenshot'
  | 'activate' | 'show' | 'click' | 'scroll' | 'drag' | 'pressKey' | 'typeText' | 'paste';

export function computerUseEntry(ctx: Context, agent?: Agent) {
  if (!agent) return null;
  if (ctx.tools.get('cua', agent)) return 'cua';
  if (ctx.tools.get('cua_run_code', agent)) return 'cua_run_code';
  return null;
}

/** Select the admitted entry before dispatch. An uncertain input must never be replayed via another entry. */
export async function callComputerUse(ctx: Context, agent: Agent, method: Method,
  params: Record<string, unknown>, signal: AbortSignal): Promise<{value: unknown; images: Image[]}> {
  const entry = computerUseEntry(ctx, agent);
  if (!entry) throw new WendaoError('CUA_UNAVAILABLE',
    '当前会话没有可直接调用的 Computer Use 入口。请在原生 Windows DSH 的插件 → 更多中启用 Computer use、配置 helper，并在标准会话中操作。');
  const operation = {method, params};
  // Only a data literal enters this fixed program; text, key names and IDs are never evaluated as code.
  const call = 'await tools.cua(JSON.parse(' + JSON.stringify(JSON.stringify(operation)) + '))';
  const args = entry === 'cua' ? operation : {
    description: 'Wendao Computer Use: ' + method,
    code: method === 'screenshot' ? 'inspect(' + call + ')' : 'inspect(JSON.stringify(' + call + '))',
  };
  const batch = await ctx.agents.withInitiator(agent, () => ctx.tools.execute({agent, signal, calls: [{
    type:'tool-call', id:randomUUID() as ToolCallId, name:entry, arguments:JSON.stringify(args),
  }]}));
  const result = batch.results[0]?.result;
  if (!result || result.isError) throw new WendaoError('CUA_FAILED', result?.error.message ?? 'Computer Use 未返回结果');
  const images = new Map<string, Image>();
  for (const message of batch.additionalContexts) {
    if (method !== 'screenshot') { agent.inject(message); continue; }
    for (const block of message.content) if (block.type === 'image') images.set(block.attachment.attachmentId, block);
    const content = message.content.filter(block => block.type !== 'image');
    if (content.length) agent.inject({...message, content});
  }
  if (method === 'screenshot') {
    for (const block of result.content) if (block.type === 'image') images.set(block.attachment.attachmentId, block);
    if (images.size !== 1) throw new WendaoError('CUA_CAPTURE_FAILED', 'Computer Use 未交付唯一的窗口截图附件');
    return {value:null, images:[...images.values()]};
  }
  if (entry === 'cua') return {value:result.value, images:[]};
  const output = z.object({logs:z.array(z.string()), outputTruncated:z.boolean().optional()}).parse(result.value);
  if (output.outputTruncated) throw new WendaoError('CUA_OUTPUT_TRUNCATED', 'Computer Use 返回内容过长；输入操作请先观察结果。');
  return {value:JSON.parse(output.logs.join('')), images:[]};
}
