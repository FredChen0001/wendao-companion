import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-tools';

// Use the tool catalog of the calling session; a provider can be installed but inactive here.
export function browserStatus(ctx: Context, agent?: Agent) {
  const provider = ctx.get('browserUse')?.providerName ?? null;
  const names = new Set(agent ? ctx.tools.schemas(agent).map(tool => tool.name) : []);
  for (const name of names) {
    const match = /^(.*?)(browser_navigate|navigate_page|stagehand_navigate)$/.exec(name);
    if (!match) continue;
    const read = ['browser_snapshot', 'take_snapshot', 'stagehand_extract'].map(s => match[1] + s).find(s => names.has(s));
    if (read) return {provider, session_tools: 'available', navigate: name, read};
  }
  return {provider, session_tools: 'not_detected', next: provider
    ? '已注册浏览器提供方。检查当前会话工具；需要时在同工作区新主会话验收，再决定是否修复提供方。'
    : '检查当前 Desktop 的浏览器工具和已安装提供方；缺少时用 Windows 套件 prepare 的 browser_setup 补装。'};
}
