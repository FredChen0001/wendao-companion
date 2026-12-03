import { uiRemote } from '../ui-remote.ts';
import {mountChat} from './chat.tsx';
import {mountBench} from './workbench.tsx';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-client-locale/client';
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client';
import type {} from '@deepseek-ai/dsh-client-ui-settings/client';
import { useState } from 'react';

const zh = {
  title: '问道助手', intro: '在本机查询游戏资料，记录角色成长和管理构筑。',
  setup: '开始使用', steps: ['在 Windows 套件目录打开 START-HERE.md。', '把资料 ZIP 放在 START-HERE.md 旁边，让 Agent 导入当前目录的资料。', '创建角色档案并选择服务器、版本和赛季。'],
  status: '查看状态', import: '导入数据', player: '角色档案',
  statusPrompt: '请调用 wendao_status 查看问道助手状态。',
  importPrompt: '请按 START-HERE.md 导入当前工作目录里的问道资料 ZIP。',
  playerPrompt: '请使用 wendao_player 列出我的角色档案，并帮助我选择游戏服务器和版本。',
  copy: '复制到剪贴板', copied: '已复制，请粘贴到 DSH 对话中', failed: '无法访问剪贴板，请手动复制下面的文字。',
};
const en = {
  title: 'Wendao companion', intro: 'Search local game knowledge, record character progress and manage builds.',
  setup: 'Get started', steps: ['Open START-HERE.md in the Windows kit.', 'Place the data ZIP beside START-HERE.md and ask the agent to import it.', 'Create a character and choose the realm, patch and league.'],
  status: 'Status', import: 'Import data', player: 'Characters',
  statusPrompt: 'Call wendao_status to show my Wendao companion status.',
  importPrompt: 'Follow START-HERE.md and import the data ZIP in the current workspace.',
  playerPrompt: 'List my characters with wendao_player and help select a game context.',
  copy: 'Copy', copied: 'Copied. Paste into a DSH conversation.', failed: 'Clipboard unavailable. Copy the text below manually.',
};
type Copy = typeof zh;
function Page({ copy }: { copy: Copy }) {
  const [prompt, setPrompt] = useState(copy.statusPrompt); const [message, setMessage] = useState('');
  return <section style={{ padding: 24, maxWidth: 760, lineHeight: 1.65 }}>
    <h2>{copy.title}</h2><p>{copy.intro}</p><h3>{copy.setup}</h3>
    <ol>{copy.steps.map(step => <li key={step}>{step}</li>)}</ol>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '20px 0' }}>
      {(['status', 'import', 'player'] as const).map(action => <button key={action} onClick={() => { setPrompt(copy[`${action}Prompt`]); setMessage(''); }}>{copy[action]}</button>)}
    </div>
    <textarea aria-label={copy.copy} value={prompt} onChange={e => setPrompt(e.target.value)} style={{ width: '100%', minHeight: 90, boxSizing: 'border-box' }} />
    <button onClick={() => { void navigator.clipboard.writeText(prompt).then(() => setMessage(copy.copied), () => setMessage(copy.failed)); }}>{copy.copy}</button>
    <p role="status">{message}</p>
  </section>;
}
export const inject = ['slots', 'locale', 'sessions', 'layout', 'sidebarRight','sidebarRightTabs','remote'];
export async function apply(ctx: Context) {
  const unmount = await ctx.remote.$mount(uiRemote);
  ctx.inject(['remote.wendaoUi'], ui => {
    mountBench(ui);
    mountChat(ui);
  });
  const copy = () => ctx.locale.getSnapshot().active.startsWith('zh') ? zh : en;
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id: 'wendao', order: 70, label: () => copy().title,
    inject: () => ({ copy: copy() }),
  }, Page));
  return unmount;
}
