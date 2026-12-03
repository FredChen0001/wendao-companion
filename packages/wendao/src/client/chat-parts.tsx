import type { Suggestion } from '../suggestion-types.ts';
import type { ChatAppearance } from './chat-preferences.ts';
import { useId, useMemo, type ReactNode } from 'react';

type IconName = 'book' | 'price' | 'trade' | 'build';
function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, string> = {
    book: 'M3 5q5-2 9 1 4-3 9-1v14q-5-2-9 1-4-3-9-1z M12 6v14',
    price: 'M3 17l5-6 4 3 8-9 M15 5h5v5',
    trade: 'M4 8h15l-4-4 M20 16H5l4 4',
    build:
      'M12 3 5 6v5c0 4.8 2.9 8.1 7 10 4.1-1.9 7-5.2 7-10V6z M9.5 12l1.7 1.7 3.6-4',
  };
  return (
    <svg
      className="wd-chat-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
type BuildButtonProps = { en: boolean; openBuild: () => void };
function BuildButton({ en, openBuild }: BuildButtonProps) {
  return (
    <button type="button" className="wd-chat-build" onClick={openBuild}>
      <span className="wd-chat-build-icon" aria-hidden="true">
        B
      </span>
      {en ? 'My Build' : '我的 Build'}
    </button>
  );
}
export function ChatControls({
  en,
  openBuild,
  style,
  saving,
  error,
  select,
}: BuildButtonProps & {
  style: ChatAppearance;
  saving: boolean;
  error: boolean;
  select: (value: ChatAppearance) => void;
}) {
  const label = en ? 'Chat appearance' : '聊天样式';
  return (
    <div className="wd-chat-controls">
      <BuildButton en={en} openBuild={openBuild} />
      <label>
        <span>{label}</span>
        <select
          aria-label={label}
          value={style}
          disabled={saving}
          onChange={(event) =>
            select(event.target.value === 'dsh' ? 'dsh' : 'custom')
          }
        >
          <option value="custom">{en ? 'Wendao custom' : '问道定制'}</option>
          <option value="dsh">{en ? 'DSH default' : 'DSH 默认'}</option>
        </select>
      </label>
      {error && (
        <span role="alert">
          {en ? 'Could not save the style. Try again.' : '样式保存失败，请重试'}
        </span>
      )}
    </div>
  );
}
export function SuggestionDock({
  en,
  custom,
  suggestions,
  disabled,
  replaceDraft,
}: {
  en: boolean;
  custom: boolean;
  suggestions: readonly Suggestion[];
  disabled: boolean;
  replaceDraft: (text: string) => void;
}) {
  if (!custom && !suggestions.length) return null;
  return (
    <div className={custom ? 'wd-chat-dock' : 'wd-suggestion-dock'}>
      {custom && (
        <div className="wd-chat-welcome">
          <h2>{en ? 'Your Path of Exile companion' : '你的流放之路助手'}</h2>
        </div>
      )}
      {suggestions.length > 0 && (
        <div
          className="wd-chat-suggestions"
          role="group"
          aria-label={en ? 'Wendao suggestions' : '问道建议'}
        >
          <span className="wd-suggestion-label">
            <span aria-hidden="true">✦ </span>
            {en ? 'Wendao suggestions' : '问道建议'}
          </span>
          {suggestions.map(({ label, prompt }, index) => (
            <button
              type="button"
              key={index}
              disabled={disabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => replaceDraft(prompt)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const toolLabels: Record<string, readonly [string, string, IconName]> = {
  wiki_search: ['机制资料', 'Wiki', 'book'],
  db_query: ['游戏数据库', 'Game database', 'book'],
  translation_tool: ['游戏译名', 'Translation', 'book'],
  economy_price_tool: ['物品行情', 'Market prices', 'price'],
  trade_search_tool: ['交易市集', 'Trade search', 'trade'],
  build_read_tool: ['构筑槽位', 'Build slots', 'build'],
  build_set_main_skill_tool: ['主技能', 'Main skill', 'build'],
  build_details_tool: ['构筑明细', 'Build details', 'build'],
  build_passive_tree_tool: ['天赋盘', 'Passive tree', 'build'],
  build_equip_item_tool: ['更换装备', 'Equipment change', 'build'],
  build_change_gem_tool: ['替换宝石', 'Gem change', 'build'],
  build_remove_gem_tool: ['移除辅助', 'Remove support', 'build'],
  build_add_support_tool: ['添加辅助', 'Add support', 'build'],
  wendao_data_schema: ['资料结构', 'Data schema', 'book'],
  wendao_data_query: ['资料查询', 'Data query', 'book'],
  wendao_data_search: ['资料检索', 'Library search', 'book'],
  wendao_data_packs: ['资料包', 'Data packs', 'book'],
  wendao_player: ['角色档案', 'Characters', 'build'],
  wendao_upgrade: ['本地升级', 'Local upgrade', 'book'],
  wendao_status: ['问道状态', 'Wendao status', 'book'],
};

type Row = Record<string, unknown>;
const row = (v: unknown): Row =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {};
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.map(row) : []);
const str = (v: unknown) =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : '';
function TradeLink({ url, en }: { url: unknown; en: boolean }) {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url);
    if (
      !['https://www.pathofexile.com', 'https://poe.game.qq.com'].includes(
        u.origin,
      ) ||
      !u.pathname.startsWith('/trade/search/')
    )
      return null;
    return (
      <a
        className="wd-tool-link"
        href={u.href}
        target="_blank"
        rel="noopener noreferrer"
      >
        {en ? 'Open trade search' : '打开交易市集'} ↗
      </a>
    );
  } catch {
    return null;
  }
}
function Result({ name, v, en }: { name: string; v: Row; en: boolean }) {
  const l = (zh: string, eng: string) => (en ? eng : zh);
  const facts: [string, string][] = [];
  const add = (label: string, value: unknown) => {
    const s = str(value);
    if (s) facts.push([label, s]);
  };
  let body: ReactNode = null;
  if (name === 'economy_price_tool') {
    add(l('赛季', 'League'), v.league);
    for (const i of rows(v.items).slice(0, 3)) {
      const unit =
        typeof i.chaos_value === 'number' ? 'Chaos Orb' : str(i.primary);
      const n = i.chaos_value ?? i.primary_value;
      if (unit && typeof n === 'number')
        add(
          str(i.name),
          n.toLocaleString(en ? 'en' : 'zh-CN', { maximumFractionDigits: 2 }) +
            ' ' +
            unit,
        );
    }
    if (Array.isArray(v.items) && !v.items.length)
      body = <p>{l('没有匹配的报价', 'No matching prices')}</p>;
    if (v.stale === true)
      add(l('数据', 'Data'), l('缓存报价', 'Cached prices'));
  } else if (name === 'trade_search_tool') {
    add(l('赛季', 'League'), v.league);
    if (v.leagues)
      body = (
        <p>
          {rows(v.leagues)
            .map((x) => str(x.text))
            .filter(Boolean)
            .join(' · ')}
        </p>
      );
    else if (v.url) {
      const q = row(v.query);
      add(
        l('物品', 'Item'),
        str(q.name) ||
          str(row(q.name).option) ||
          str(q.type) ||
          str(row(q.type).option),
      );
      const filters = row(row(row(q.filters).type_filters).filters);
      add(l('类别', 'Category'), row(filters.category).option);
      add(l('稀有度', 'Rarity'), row(filters.rarity).option);
      body = <TradeLink en={en} url={v.url} />;
    } else if (v.reason) body = <p>{str(v.reason)}</p>;
  } else if (name.startsWith('build_')) {
    add(l('槽位', 'Slot'), v.slot);
    const sum = row(v.summary),
      meta = row(sum.meta),
      stats = row(sum.stats),
      delta = row(v.delta);
    add(l('装备', 'Item'), row(v.equipped).name);
    add(l('主技能', 'Main skill'), meta.main_skill_name);
    for (const [key, lab] of [
      ['CombinedDPS', l('合并 DPS', 'Combined DPS')],
      ['Life', l('生命', 'Life')],
    ] as const) {
      const n = stats[key],
        change = delta[key];
      if (typeof n === 'number')
        add(
          lab,
          Math.round(n).toLocaleString() +
            (typeof change === 'number' && change !== 0
              ? ' (' +
                (change > 0 ? '+' : '') +
                Math.round(change).toLocaleString() +
                ')'
              : ''),
        );
    }
    if (Array.isArray(v.slots))
      add(
        l('已使用槽位', 'Occupied slots'),
        rows(v.slots).filter((i) => i.revision).length + ' / ' + v.slots.length,
      );
    if (v.tree_version) add(l('天赋树', 'Tree'), v.tree_version);
    if (v.deleted === true) body = <p>{l('构筑已删除', 'Build deleted')}</p>;
    if (v.copied === true)
      body = <p>{l('分享码已复制', 'Share code copied')}</p>;
  } else if (name === 'wiki_search') {
    const hits = rows(v.results);
    const title = str(row(v.source).title) || str(row(hits[0]?.source).title);
    add(l('词条', 'Article'), title);
    const snippet = str(v.text) || str(hits[0]?.snippet);
    if (snippet)
      body = (
        <p>
          {snippet.slice(0, 180)}
          {snippet.length > 180 ? '…' : ''}
        </p>
      );
    else if (Array.isArray(v.results)) add(l('匹配数', 'Matches'), hits.length);
  } else if (name === 'translation_tool') {
    for (const [a, b] of Object.entries(row(v.labels)).slice(0, 3)) add(a, b);
    for (const i of rows(v.terms).slice(0, 3))
      add(str(i.matched), i.translation);
  } else {
    add(l('版本', 'Version'), v.version);
    add(l('工作区', 'Workspace'), v.workspace_path);
    add(l('资料版本', 'Release'), v.release_id ?? v.active_release_id);
    add(l('阶段', 'Phase'), v.phase);
    if (Array.isArray(v.rows))
      add(l('返回行数', 'Rows returned'), v.rows.length);
    if (Array.isArray(v.datasets))
      add(l('数据集', 'Datasets'), v.datasets.length);
    if (Array.isArray(v.items)) add(l('匹配数', 'Matches'), v.items.length);
    if (Array.isArray(v.characters))
      add(l('角色', 'Characters'), v.characters.length);
  }
  if (!facts.length && !body) return null;
  return (
    <div className="wd-tool-data">
      {facts.length > 0 && (
        <dl>
          {facts.map(([k, val], i) => (
            <div key={i}>
              <dt>{k}</dt>
              <dd>{val}</dd>
            </div>
          ))}
        </dl>
      )}
      {body}
    </div>
  );
}

export function ToolCard({
  name,
  en,
  phase,
  error,
  text,
  args,
  open,
  toggle,
  inspect,
}: {
  name: string;
  en: boolean;
  phase: 'preparing' | 'start' | 'result';
  error: boolean;
  text: string;
  args?: string;
  open: boolean;
  toggle: () => void;
  inspect?: () => void;
}) {
  const id = useId();
  const [zh, label, icon] = toolLabels[name]!;
  const status = error
    ? en
      ? 'Failed'
      : '失败'
    : phase === 'result'
      ? en
        ? 'Complete'
        : '完成'
      : en
        ? 'Running'
        : '处理中';
  const value = useMemo(() => {
    if (phase === 'result' && !error) {
      try {
        return row(JSON.parse(text));
      } catch {
        /* The original output remains available. */
      }
    }
    return {};
  }, [phase, error, text]);
  return (
    <article className="wd-tool-card" data-failed={error}>
      <button
        className="wd-tool-head"
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={id}
      >
        <Icon name={icon} />
        <strong>{en ? label : zh}</strong>
        <span className="wd-tool-state">{status}</span>
        <span aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      {phase === 'result' &&
        (error ? (
          <div className="wd-tool-data">
            <p>{text.slice(0, 240)}</p>
          </div>
        ) : (
          <Result name={name} v={value} en={en} />
        ))}
      <div id={id} hidden={!open}>
        {open && (
          <>
            {args && (
              <pre>
                <b>{en ? 'Arguments' : '调用参数'}</b>
                {'\n'}
                {args}
              </pre>
            )}
            <pre>
              {text || (en ? 'Waiting for a result…' : '等待返回结果…')}
            </pre>
            {inspect && (
              <button className="wd-inspect" onClick={inspect}>
                {en ? 'Inspect call' : '查看调用记录'}
              </button>
            )}
          </>
        )}
      </div>
    </article>
  );
}
