import { workspaceAction } from './workspace-action.ts';
import { WendaoIcon } from './brand.tsx';
import {
  Component,
  useContext,
  useMemo,
  useRef,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-remotes/client";
import type { UseSessions } from "@deepseek-ai/dsh-client-ui-session/client";
import type {
  ISessions,
  SessionListState,
} from "@deepseek-ai/dsh-api-session-controller/client";
import {
  BuildLanguage,
  LanguageButtons,
  useBuildText,
  type Language,
} from "./build-language.tsx";
import type { UseSidebarRightTabInfo } from "@deepseek-ai/dsh-client-ui-sidebar-right/client";
declare module "@deepseek-ai/dsh-client-ui-sidebar-right/client" {
  interface SidebarRightTabParamsMap {
    wendaoBuild: { slot?: number; sequence?: number };
  }
}
import { PassiveTree } from "./passive-tree.tsx";
import { benchStyle } from "./workbench-style.ts";
import { watchBuildReads, type BuildView } from "./build-view.ts";
import type {} from "@deepseek-ai/dsh-client-ui-sidebar/client";
import type { MainPanelId } from "@deepseek-ai/dsh-client-ui-layout/client";
import type { SessionId } from "@deepseek-ai/dsh-session/types";

type BenchProps = {
  useSessions: UseSessions;
  execute: (
    session: SessionId,
    name: string,
    args: Record<string, unknown>,
    workspaceId?: string,
  ) => Promise<string>;
  initial?: BuildView;
  beside: (session: SessionId, slot: number) => void;
  back: () => void;
};

type Stats = Record<string, number>;
type BuildItem = {
  slot: string;
  name?: string;
  title?: string;
  type?: string;
  baseName?: string;
  rarity?: string;
  raw?: string;
  statLines?: string[];
  unrecorded?: boolean;
};
type Details = {
  items?: BuildItem[];
  wickerman?: BuildItem[];
  skills?: {
    label?: string;
    slot?: string;
    isMain?: boolean;
    index?: number;
    mainActiveSkill?: number;
    activeChoices?: {index: number; name: string}[];
    gems: {
      nameSpec?: string;
      gemName?: string;
      level?: number;
      quality?: number;
      isSupport?: boolean;
      enabled?: boolean;
      statLines?: string[];
    }[];
  }[];
};
type BuildData = {
  show_tree?: boolean;
  revision?: string;
  summary?: {
    stats?: Stats;
    meta?: {
      ascendancy?: string;
      class?: string;
      level?: number;
      main_skill_name?: string;
    };
  };
  before?: { stats?: Stats };
  delta?: Stats;
  details?: Details;
};
const sections = [
  {
    title: "输出",
    stats: [
      ["TotalDPS", "总 DPS"],
      ["CombinedDPS", "合并 DPS"],
      ["FullDPS", "完整 DPS"],
    ],
  },
  {
    title: "防御",
    stats: [
      ["Life", "生命"],
      ["EnergyShield", "能量护盾"],
      ["TotalEHP", "有效血池"],
      ["PhysicalMaximumHitTaken", "物理最大承伤"],
    ],
  },
  {
    title: "抗性",
    stats: [
      ["FireResist", "火焰"],
      ["ColdResist", "冰霜"],
      ["LightningResist", "闪电"],
      ["ChaosResist", "混沌"],
    ],
  },
] as const;

function decode(text: string): BuildData {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
}
const workbenchTabs = [
  { id: "builds", label: "构筑", Page: BuildPages },
] as const;

function Bench({ useSessions, execute, back, beside }: BenchProps) {
  const t = useBuildText();
  const list: SessionListState = useSessions(
    (state: SessionListState) => state,
  );
  const available = list.ids.filter((id) => !list.byId[id]?.origin);
  const foreground = available.find(
    (id) => (list.byId[id]?.retainedBy.mainView ?? 0) > 0,
  );
  const [choices, setChoices] = useState<{id:string; path:string; title:string; sessionIds:SessionId[]}[]>([]);
  const [chosen, setChosen] = useState("");
  const [loadError, setLoadError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const hostSession = foreground ?? available[0];
  const sessionListKey = JSON.stringify(available);
  useEffect(() => {
    let live = true;
    setLoadError("");
    if (!hostSession) { setChoices([]); return; }
    execute(hostSession, "workspaces", {}).then(text => {
      const workspaces = JSON.parse(text);
      if (live) setChoices(workspaces);
    }).catch(e => { if (live) { setChoices([]); setLoadError(String(e)); } });
    return () => { live = false; };
  }, [execute, hostSession, sessionListKey, refresh]);
  const workspace = choices.find(w => w.id === chosen)
    ?? choices.find(w => foreground && w.sessionIds.includes(foreground))
    ?? (choices.length === 1 ? choices[0] : undefined);
  const sid = workspace?.sessionIds.find(id => id === foreground)
    ?? workspace?.sessionIds.find(id => available.includes(id));
  const workspaceId = workspace?.id;
  const runHere = useMemo<BenchProps["execute"]>(() =>
    (session, name, args) => execute(session, name, args, workspaceId), [execute, workspaceId]);
  const [tab, setTab] = useState<(typeof workbenchTabs)[number]>(workbenchTabs[0]);
  const TabPage = tab.Page;
  return (
    <main className="wd-bench">
      <style>{benchStyle}</style>
      <div className="wd-shell">
        <header className="wd-header">
          <div>
            <h1>{t("问道助手")}</h1>
            <nav aria-label={t("问道功能")}>
              {workbenchTabs.map((item) => (
                <button
                  aria-pressed={tab.id === item.id}
                  key={item.id}
                  onClick={() => setTab(item)}
                >
                  {t(item.label)}
                </button>
              ))}
            </nav>
          </div>
          <button className="wd-back" onClick={back}>
            {t("返回对话")}
          </button>
        </header>
        <label className="wd-session">
          {t("工作区")}
          <select value={workspace?.id ?? ""} onChange={e => setChosen(e.target.value)}>
            {!workspace && <option value="">{t("选择工作区")}</option>}
            {choices.map(w => <option key={w.id} value={w.id}>{w.title} · {w.path}</option>)}
          </select>
        </label>
        {loadError && <p role="alert">{loadError} <button onClick={() => setRefresh(n => n + 1)}>{t("重试")}</button></p>}
        {!sid && <p role="status">{t("请在所选工作区打开一个主会话。")}</p>}
        {sid && <TabPage key={workspaceId} sid={sid} execute={runHere}
          beside={sid === foreground ? (slot) => beside(sid, slot) : undefined} />}
      </div>
    </main>
  );
}

type SheetProps = Pick<BenchProps, "execute" | "initial"> & {
  sid: SessionId;
  slot: number;
};
type SlotPreview = {
  slot: number;
  revision: string | null;
  summary?: BuildData["summary"];
  summary_source?: "calculation" | "xml";
};

const buildChanges = new EventTarget();

function BuildPages({ sid, execute, initialSlot, initial, beside }: Pick<SheetProps, "sid" | "execute" | "initial"> & {
  initialSlot?: number;
  beside?: (slot: number) => void;
}) {
  const t = useBuildText();
  const [slot, setSlot] = useState(initialSlot);
  const [preview, setPreview] = useState<SlotPreview>();
  const [seed, setSeed] = useState(initial);
  const previousSlot = useRef<number | undefined>(undefined);
  function home() {
    previousSlot.current = slot;
    setSlot(undefined);
    setPreview(undefined);
    setSeed(undefined);
  }
  return <>
    <div className="wd-heading">
      <BuildTitle />
      <LanguageButtons />
    </div>
    {slot ? <>
      <nav className="wd-detail-nav" aria-label={t("构筑导航")}>
        <button autoFocus={!!preview} onClick={home}>← {t("返回构筑总览")}</button>
        {beside && <button onClick={() => beside(slot)}>{t("并排查看")}</button>}
      </nav>
      <BuildSheet key={slot} sid={sid} slot={slot} execute={execute} initial={seed} preview={preview} />
    </> : <BuildOverview sid={sid} execute={execute} initial={seed} focusSlot={previousSlot.current} open={(entry) => {
      setSeed(undefined);
      setPreview(entry);
      setSlot(entry.slot);
    }} />}
  </>;
}

function BuildOverview({ sid, execute, initial, open, focusSlot }: Pick<SheetProps, "sid" | "execute" | "initial"> & {
  open: (entry: SlotPreview) => void;
  focusSlot?: number;
}) {
  const t = useBuildText();
  const { language } = useContext(BuildLanguage);
  const [slots, setSlots] = useState<SlotPreview[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [deletion, setDeletion] = useState<SlotPreview>();
  const [deleting, setDeleting] = useState(false);
  const returnFocus = useRef(focusSlot);
  const summaries = useMemo(() => slots.map(({summary}) => ({summary})), [slots]);
  const {term} = useBuildTerms(summaries, sid, execute, language);
  const format = useMemo(() => new Intl.NumberFormat(language, {
    notation: "compact", maximumFractionDigits: 1,
  }), [language]);
  useEffect(() => {
    const reload = () => setRefresh(v => v + 1);
    buildChanges.addEventListener(sid, reload);
    return () => buildChanges.removeEventListener(sid, reload);
  }, [sid]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const resultText = initial && refresh === 0
      ? initial.error ? Promise.reject(Error(initial.text)) : Promise.resolve(initial.text)
      : execute(sid, "build_read_tool", {action: "list"});
    resultText.then(text => {
      if (!active) return;
      const result = JSON.parse(text);
      if (!Array.isArray(result.slots) || result.slots.length !== 5) throw Error("无法读取槽位列表");
      setSlots(result.slots);
    }).catch(e => {
      if (active) setError(e instanceof Error ? e.message : String(e));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [sid, execute, initial, refresh]);
  async function remove(entry: SlotPreview) {
    if (!entry.revision || deleting) return;
    setDeleting(true);
    setError("");
    try {
      await execute(sid, "build_read_tool", {action: "delete", slot: entry.slot, revision: entry.revision, confirm: true});
      setDeletion(undefined);
      returnFocus.current = entry.slot;
      setSlots(current => current.map(s => s.revision === entry.revision ? {slot:s.slot, revision:null} : s));
      buildChanges.dispatchEvent(new Event(sid));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setDeletion(undefined);
    } finally { setDeleting(false); }
  }
  return <section aria-label={t("构筑总览")} className="wd-overview" aria-busy={loading}>
    <div className="wd-overview-head">
      <h3>{t("构筑总览")}</h3>
      {slots.length > 0 && <small>{t("已使用")} {slots.filter(s => s.revision).length} / {slots.length}</small>}
      <button disabled={loading} onClick={() => setRefresh(v => v + 1)}>{t(error ? "重试" : "刷新")}</button>
    </div>
    {loading && !slots.length && <p role="status">{t("正在读取槽位…")}</p>}
    {error && <p className="wd-error" role="alert">{t(error)}</p>}
    <div className="wd-slot-grid">
      {slots.map(entry => {
        const meta = entry.summary?.meta;
        const stats = entry.summary?.stats;
        const character = term(meta?.ascendancy) || term(meta?.class);
        return <div key={entry.slot} className="wd-slot-wrap">
          <button className="wd-slot-card" data-empty={!entry.revision} disabled={deleting}
          ref={node => {
            if (node && entry.slot === returnFocus.current) {
              node.focus();
              returnFocus.current = undefined;
            }
          }}
          onClick={() => open(entry)}>
          <span className="wd-slot-top">{t("槽位")} {String(entry.slot).padStart(2, "0")}
            <span aria-hidden="true">{entry.revision ? "→" : "+"}</span></span>
          {entry.revision ? <>
            <strong>{term(meta?.main_skill_name) || character || t("已保存的构筑")}</strong>
            <span className="wd-slot-meta">{[meta?.main_skill_name && character, meta?.level && t("等级") + " " + meta.level].filter(Boolean).join(" · ")}</span>
            <span className="wd-slot-stats">{([["CombinedDPS", "合并 DPS"], ["Life", "生命"], ["TotalEHP", "有效血池"]] as const).map(([key,label]) =>
              stats?.[key] !== undefined && <span key={key}>{t(label)} <b>{format.format(stats[key])}</b></span>)}</span>
            {entry.summary_source === "xml" && <small>{t("来自已保存的 PoB 构筑")}</small>}
          </> : <>
            <strong>{t("空槽位")}</strong>
            <span className="wd-slot-meta">{t("导入构筑")}</span>
          </>}
        </button>
        {entry.revision && (deletion?.revision === entry.revision
          ? <div className="wd-delete-confirm" role="group" aria-label={t("删除构筑")}>
              <span>{t("删除此槽位及其修改历史？")}</span>
              <button disabled={deleting} onClick={() => setDeletion(undefined)}>{t("取消")}</button>
              <button className="wd-delete" disabled={deleting} onClick={() => void remove(entry)}>{t("确认删除")}</button>
            </div>
          : <button className="wd-delete" aria-label={t("删除构筑") + " · " + t("槽位") + " " + entry.slot}
              disabled={deleting} onClick={() => setDeletion(entry)}>{t("删除构筑")}</button>)}
        </div>;
      })}
    </div>
  </section>;
}
// PoB uses these four slot IDs for Viscera, distinct from Helmet, Body Armour, Gloves and Boots.
const wickermanParts = new Map([
  ["Head", "头部"],
  ["Body", "躯干"],
  ["Arm", "上肢"],
  ["Leg", "下肢"],
]);

const slotsZh: Record<string, string> = {
  Viscera: "柳条人组件",
  "Weapon 1": "主手武器",
  "Weapon 2": "副手武器",
  "Weapon 1 Swap": "换装主手",
  "Weapon 2 Swap": "换装副手",
  Helmet: "头部",
  Helm: "头部",
  "Body Armour": "胸甲",
  Gloves: "手套",
  Boots: "鞋子",
  Belt: "腰带",
  Amulet: "项链",
  "Ring 1": "戒指 1",
  "Ring 2": "戒指 2",
  Trinket: "饰品",
  Flask: "药剂",
  "Abyssal Socket": "深渊插槽",
  Rarity: "稀有度",
  Unique: "暗金",
  Rare: "稀有",
  Magic: "魔法",
  Normal: "普通",
  Quality: "品质",
  Sockets: "插槽",
  "Physical Damage": "物理伤害",
  "Fire Damage": "火焰伤害",
  "Cold Damage": "冰霜伤害",
  "Lightning Damage": "闪电伤害",
  "Chaos Damage": "混沌伤害",
  "Life Recovered": "生命回复量",
  "Mana Recovered": "魔力回复量",
  Duration: "持续时间",
  "Charges per Use": "每次使用消耗充能",
  "Maximum Charges": "最大充能",
  "Mana Burn Interval": "魔力燃烧间隔",
  Cooldown: "冷却时间",
  Radius: "半径",
  "Limited to": "装备数量上限",
  "Weapon DPS": "武器 DPS",
  "Chance to Block": "格挡率",
  Ward: "结界",
  "Elemental Damage": "元素伤害",
  "Critical Strike Chance": "暴击率",
  "Attacks per Second": "每秒攻击次数",
  Armour: "护甲",
  "Evasion Rating": "闪避值",
  "Energy Shield": "能量护盾",
  Requirements: "需求",
  "Item Level": "物品等级",
  LevelReq: "需求等级",
  Corrupted: "已腐化",
  Implicits: "固有词缀数",
};
function useBuildTerms(
  data: BuildData | BuildData[],
  sid: SessionId,
  execute: BenchProps["execute"],
  language: Language,
) {
  const words = useMemo(() => {
    const result = new Set<string>();
    function add(s?: string) {
      if (!s || s.length > 2000 || !s.trim()) return;
      if (language === "en" ? !/[\u3400-\u9fff]/.test(s) : !/[A-Za-z]/.test(s))
        return;
      result.add(s);
    }
    for (const build of Array.isArray(data) ? data : [data]) {
      const m = build.summary?.meta;
      [m?.main_skill_name, m?.class, m?.ascendancy].forEach(add);
    }
    if (Array.isArray(data)) return [...result];
    data.details?.skills?.forEach((g) => {
      add(g.slot);
      if (Array.isArray(g.activeChoices)) g.activeChoices.forEach(c => add(c.name));
      if (Array.isArray(g.gems)) g.gems.forEach(gem => {
        add(gem.gemName || gem.nameSpec);
        if (Array.isArray(gem.statLines)) gem.statLines.forEach(add);
      });
    });
    [...(data.details?.items ?? []), ...(data.details?.wickerman ?? [])].forEach((item) => {
      [item.title, item.name, item.type, item.baseName, item.slot?.replace(/^Tree:/, "")].forEach(add);
      if (Array.isArray(item.statLines)) item.statLines.forEach(add);
    });
    return [...result];
  }, [data, language]);
  const [translated, setTranslated] = useState<{
    words: string[];
    labels: Record<string, string>;
    unavailable: boolean;
  }>();
  useEffect(() => {
    let live = true;
    async function load() {
      const labels: Record<string, string> = {};
      let unavailable = false;
      try {
        for (let i = 0; live && i < words.length; i += 512) {
          const text = await execute(sid, "translation_tool", {
            text: words.slice(i, i + 512),
            target: language,
          });
          Object.assign(labels, JSON.parse(text).labels);
        }
      } catch {
        unavailable = true;
      }
      if (live) setTranslated({ words, labels, unavailable });
    }
    void load();
    return () => {
      live = false;
    };
  }, [words, language, sid, execute]);
  const labels = translated?.words === words ? translated.labels : {};
  function term(s?: string): string {
    if (!s) return "";
    if (language === "zh") {
      if (Object.hasOwn(slotsZh, s)) return slotsZh[s]!;
      if (s.startsWith("Tree:")) return "天赋树：" + term(s.slice(5));
      const numbered = /^(Flask|Abyssal Socket) (\d+)$/.exec(s);
      if (numbered) return slotsZh[numbered[1]!] + " " + numbered[2];
      const pair = /^([^:]+):\s*(.+)$/.exec(s);
      if (pair && Object.hasOwn(slotsZh, pair[1]!)) {
        const value = pair[2]!;
        const rarity = value.slice(0, 1) + value.slice(1).toLowerCase();
        return slotsZh[pair[1]!] + "：" + (slotsZh[rarity] || value);
      }
    }
    return Object.hasOwn(labels, s) ? labels[s]! : s;
  }
  return {
    term,
    unavailable: translated?.words === words && translated.unavailable,
  };
}

function BuildSheet({ sid, slot, execute, initial, preview }: SheetProps & {preview?: SlotPreview}) {
  const [data, setData] = useState<BuildData>(() =>
    initial ? decode(initial.text) : {summary: preview?.summary, revision: preview?.revision ?? undefined},
  );
  const [error, setError] = useState(initial?.error ? initial.text : "");
  const [treeOpen, setTreeOpen] = useState(() => !!data.show_tree);
  const [empty, setEmpty] = useState(preview?.revision === null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [build, setBuild] = useState("");
  const t = useBuildText();
  const { language } = useContext(BuildLanguage);
  const format = useMemo(
    () => new Intl.NumberFormat(language, { maximumFractionDigits: 1 }),
    [language],
  );
  const { term, unavailable } = useBuildTerms(data, sid, execute, language);
  function failed(e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    if (/当前槽位为空|先使用 build_read_tool 导入/.test(message)) {
      setEmpty(true);
      setData({});
      setError("");
    } else setError(message);
  }
  useEffect(() => {
    let active = true;
    if (initial?.error) {
      failed(initial.text);
      return;
    }
    const supplied = initial && decode(initial.text);
    if (preview?.revision === null || (supplied?.summary && supplied.details?.skills && supplied.details.items)) return;
    setBusy(true);
    execute(sid, "build_details_tool", { slot })
      .then((text) => {
        if (!active) return;
        const next = decode(text);
        setData((old) => ({
          ...next,
          details: next.details ?? (old.revision === next.revision ? old.details : undefined),
        }));
      })
      .catch((e) => {
        if (active) failed(e);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [sid, slot, execute, initial, preview]);

  async function act(
    name: string,
    args: Record<string, unknown>,
    success = "",
  ) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const text = await execute(sid, name, { ...args, slot,
        ...(success ? {include_details: true} : {}),
      });
      const next = decode(text);
      if (args.action === "export_code") {
        if (JSON.parse(text).copied !== true) throw Error(t("分享码复制失败"));
        setNotice("PoB 分享码已复制到剪贴板");
        return;
      }
      setData((old) =>
        old.revision && old.revision === next.revision
          ? { ...old, ...next }
          : next,
      );
      setEmpty(false);
      if (success) {
        buildChanges.dispatchEvent(new Event(sid));
        setNotice(success);
        if (args.action === "import") setBuild("");
      }
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  }
  const meta = data.summary?.meta;
  const stats = data.summary?.stats;
  const revision = data.revision;
  const groups = data.details?.skills;
  const selectable = Array.isArray(groups) ? groups.filter(g => g.index && Array.isArray(g.activeChoices) && g.activeChoices.length) : [];
  const main = selectable.find(g => g.isMain);
  const copied = notice === "PoB 分享码已复制到剪贴板";
  return (
    <section className="wd-sheet" aria-busy={busy}>
      <header className="wd-sheet-head">
        <div>
          <small>
            {t("槽位")} {String(slot).padStart(2, "0")}
          </small>
          <h3>
            {term(meta?.main_skill_name || meta?.ascendancy) ||
              t(empty ? "空槽位" : "构筑概览")}
          </h3>
          <p>
            {[
              meta?.level && `${t("等级")} ${meta.level}`,
              term(meta?.class),
              term(meta?.ascendancy),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {!empty && <button disabled={busy} onClick={() => act("build_details_tool", {})}>
          {t("刷新指标")}
        </button>}
      </header>
      {busy && (
        <p className="wd-message" role="status">
          {t("正在读取或计算构筑…")}
        </p>
      )}
      {error && (
        <p className="wd-error" role="alert">
          {t(error)}
        </p>
      )}
      {notice && !copied && (
        <p className="wd-message" role="status">
          {t(notice)}
        </p>
      )}
      {selectable.length > 0 && <label className="wd-main-skill">
        {t("计算 DPS 的主技能")}
        <select disabled={busy || !revision} value={main ? main.index + "/" + main.mainActiveSkill : ""}
          onChange={e => {
            const [group, active_skill] = e.target.value.split("/").map(Number);
            void act("build_set_main_skill_tool", {group, active_skill, revision}, "主技能已保存并重算");
          }}>
          {!main && <option value="" disabled>{t("选择主技能")}</option>}
          {selectable.map(g => <optgroup key={g.index} label={[t("技能组") + " " + g.index, g.label || term(g.slot)].filter(Boolean).join(" · ")}>
            {g.activeChoices!.map(c => <option key={c.index} value={g.index + "/" + c.index}>{term(c.name)}</option>)}
          </optgroup>)}
        </select>
      </label>}
      {stats && (
        <div className="wd-stats">
          {sections.map((section) => (
            <section key={section.title}>
              <h4>{t(section.title)}</h4>
              <dl>
                {section.stats.map(([k, label]) => {
                  if (stats[k] === undefined) return null;
                  const unit = k.endsWith("Resist") ? "%" : "";
                  const delta = data.delta?.[k];
                  return (
                    <div key={k}>
                      <dt>{t(label)}</dt>
                      <dd>
                        {format.format(stats[k])}
                        {unit}
                        {delta !== undefined && delta !== 0 && (
                          <small
                            className={delta > 0 ? "wd-up" : "wd-down"}
                            title={`${t("变更前")} ${data.before?.stats?.[k] ?? "—"}`}
                          >
                            {delta > 0 ? "+" : ""}
                            {format.format(delta)}
                            {unit}
                          </small>
                        )}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          ))}
        </div>
      )}
      {revision && <fieldset disabled={busy} className="wd-actions">
        <button aria-expanded={treeOpen} onClick={() => setTreeOpen(!treeOpen)}>
          {t(treeOpen ? "收起天赋盘" : "查看天赋盘")}
        </button>
        <button onClick={() => act("build_read_tool", { action: "export_code", revision })}>
          {t("复制 PoB 分享码")}
        </button>
        <span className="wd-copy-status" role="status">{copied ? t(notice) : ""}</span>
      </fieldset>}
      {treeOpen && revision && <PassiveTree sid={sid} slot={slot} revision={revision} busy={busy} execute={execute}
        edit={(node_id,allocated,effect_id)=>void act("build_passive_tree_tool", {slot,revision,node_id,effect_id,action:allocated?"refund":"allocate"}, "天赋已保存并重算")}/>}
      {empty && (
        <fieldset disabled={busy} className="wd-editor">
          <legend>{t("导入构筑")}</legend>
          <label>
            {t("PoB 分享码")}
            <textarea value={build} onChange={(e) => setBuild(e.target.value)} />
          </label>
          <button className="wd-primary" disabled={!build.trim()}
            onClick={() => act("build_read_tool", {action: "import", code: build, expect_empty: true}, "已导入构筑")}>
            {t("导入槽位")} {slot}
          </button>
        </fieldset>
      )}
      {unavailable && (
        <p className="wd-message">{t("词典不可用，部分名称显示原文。")}</p>
      )}
      {data.details && <BuildDetails details={data.details} term={term} />}
    </section>
  );
}
function AttributeDetails({ children, lines }: { children: ReactNode; lines: string[] }) {
  const t = useBuildText();
  const content = lines.length ? lines.join("\n") : t("无可显示属性");
  return <details className="wd-attribute">
    <summary>{children}</summary>
    <p className="wd-attribute-lines">{content}</p>
  </details>;
}

function BuildDetails({
  details,
  term,
}: {
  details: Details;
  term: (word?: string) => string;
}) {
  const t = useBuildText();
  const items = Array.isArray(details.items) ? details.items : [];
  const equipment = items.filter(item => !wickermanParts.has(item.slot));
  const components = details.wickerman ?? [...wickermanParts.keys()].flatMap(slot => items.filter(item => item.slot === slot));
  return (
    <div className="wd-detail-grid">
      {Array.isArray(details.skills) && (
        <section>
          <h4>{t("技能组")}</h4>
          {details.skills.map((g, i) => (
            <article key={i}>
              <strong>
                {t(g.isMain ? "主技能组" : "技能组")} {i + 1}
              </strong>{" "}
              <small>{g.label || term(g.slot)}</small>
              <div className="wd-gems">
                {Array.isArray(g.gems) &&
                  g.gems.map((gem, j) => (
                    <AttributeDetails key={j} lines={[
                      gem.level != null ? t("等级") + " " + gem.level : "",
                      gem.quality != null ? t("品质") + " " + gem.quality + "%" : "",
                      ...(Array.isArray(gem.statLines) ? gem.statLines.map(term) : []),
                    ].filter(Boolean)}>
                      <strong className={gem.enabled === false ? "wd-disabled" : gem.isSupport ? "" : "wd-active-gem"}>
                        {term(gem.gemName || gem.nameSpec)}
                      </strong>
                    </AttributeDetails>
                  ))}
              </div>
            </article>
          ))}
        </section>
      )}
      {([{label: "装备", rows: equipment}, {label: "柳条人组件", rows: components}]).map(({label, rows}) =>
        rows.length > 0 && <section key={label}>
          <h4>{t(label)}</h4>
          {rows.map((item, i) => {
            if (item.unrecorded) return <p key={item.slot} className="wd-missing-part">
              <small>{t(wickermanParts.get(item.slot) ?? item.slot)}</small> · {t("未读取到组件")}
            </p>;
            const name = item.title || item.name || item.baseName;
            return <details className="wd-attribute" key={item.slot + "/" + i}>
              <summary>
                <small>{wickermanParts.has(item.slot) ? t(wickermanParts.get(item.slot)!) : term(item.slot)}</small>{" "}
                <strong data-rarity={item.rarity?.toLowerCase()}>{term(name)}</strong>
              </summary>
              <dl className="wd-item-facts">
                <dt>{t("物品名称")}</dt><dd>{term(name) || "—"}</dd>
                <dt>{t("物品类型")}</dt><dd>{term(item.type) || "—"}</dd>
                {item.baseName && item.baseName !== name && <>
                  <dt>{t("基底")}</dt><dd>{term(item.baseName)}</dd>
                </>}
                <dt>{t("属性")}</dt>
                <dd className="wd-attribute-lines">{Array.isArray(item.statLines) && item.statLines.length
                  ? item.statLines.map(term).join("\n") : t("无可显示属性")}</dd>
              </dl>
            </details>;
          })}
        </section>
      )}
    </div>
  );
}

function BuildTitle() {
  const t = useBuildText();
  return <h2>{t("我的 Build")}</h2>;
}

function PanelFailure({ reason, back }: { reason: string; back: () => void }) {
  const t = useBuildText();
  return (
    <>
      <BuildTitle />
      <p role="alert">
        {t("无法显示构筑面板")} · {reason}
      </p>
      <button onClick={back}>{t("返回对话")}</button>
    </>
  );
}

class PanelBoundary extends Component<
  { children: ReactNode; back: () => void },
  { error?: string }
> {
  state: { error?: string } = {};
  static getDerivedStateFromError(error: unknown) {
    return { error: String(error) };
  }
  render() {
    return this.state.error ? (
      <section style={{ padding: 24 }}>
        <PanelFailure reason={this.state.error} back={this.props.back} />
      </section>
    ) : (
      this.props.children
    );
  }
}

export function mountBench(ctx: Context) {
  const key = "wendao-workbench" as MainPanelId;
  let opened: { sequence: number; view: BuildView } | undefined;
  const listeners = new Set<() => void>();
  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  };
  const snapshot = () => opened;
  const back = () => ctx.layout.selectPanel(null);
  const execute: BenchProps["execute"] = (session, name, args, workspaceId) =>
    workspaceAction(ctx, session, name, args, workspaceId);
  const kind = "wendaoBuild";
  const hostLanguage = (): Language =>
    ctx.locale.getSnapshot().active.startsWith("zh") ? "zh" : "en";
  const subscribeLocale = (notify: () => void) => ctx.locale.subscribe(notify);
  function Localized({ children }: { children: ReactNode }) {
    const host = useSyncExternalStore(subscribeLocale, hostLanguage);
    const [override, select] = useState<Language>();
    useEffect(() => { select(undefined); }, [host]);
    return (
      <BuildLanguage.Provider value={{ language: override ?? host, select }}>
        {children}
      </BuildLanguage.Provider>
    );
  }
  const title = () => (hostLanguage() === "zh" ? "我的 Build" : "My Build");
  function beside(session: SessionId, slot: number) {
    back();
    ctx.sidebarRight.openTabIn(session, kind, { params: { slot } });
  }
  function Panel({ useSessions }: Pick<BenchProps, "useSessions">) {
    return (
      <Localized>
        <PanelBoundary back={back}>
          <Bench
            useSessions={useSessions}
            execute={execute}
            back={back}
            beside={beside}
          />
        </PanelBoundary>
      </Localized>
    );
  }
  function Dock({
    sessionId,
    useTabInfo,
  }: {
    sessionId: SessionId;
    useTabInfo: UseSidebarRightTabInfo;
  }) {
    const latest = useSyncExternalStore(subscribe, snapshot);
    const { tab } = useTabInfo();
    const params = tab.navigation.params;
    const target = params && ("slot" in params || "sequence" in params) ? params : undefined;
    const requested = target?.slot;
    const slot = requested && Number.isInteger(requested) && requested >= 1 && requested <= 5 ? requested : undefined;
    const seed =
      latest &&
      latest.sequence === target?.sequence &&
      latest.view.session === sessionId &&
      latest.view.slot === slot
        ? latest
        : undefined;
    return (
      <Localized key={sessionId + "/" + tab.id + "/" + tab.navigation.revision}>
        <PanelBoundary
          back={() => tab.actions.close()}
        >
          <aside className="wd-bench">
            <style>{benchStyle}</style>
            <div className="wd-shell">
              <BuildPages key={sessionId + "/" + tab.navigation.revision}
                sid={sessionId} execute={execute} initialSlot={slot} initial={seed?.view} />
            </div>
          </aside>
        </PanelBoundary>
      </Localized>
    );
  }
  ctx.effect(() => ctx.sidebarRightTabs.register({ id: kind, kind, title }));
  ctx.slots.inject("sidebar.right.pane.tab.title", () =>
    ctx.slots.register(
      { name: "sidebar.right.pane.tab.title", key: kind },
      function DockTitle() {
        useSyncExternalStore(subscribeLocale, hostLanguage);
        return <span>{title()}</span>;
      },
    ),
  );
  ctx.slots.inject("sidebar.right.pane.tab", () =>
    ctx.slots.register({ name: "sidebar.right.pane.tab", key: kind }, Dock),
  );
  ctx.slots.inject("main", () => {
    const unregister = ctx.slots.register({ name: "main", key }, Panel);
    const stop = watchBuildReads(
      ctx.get("sessions") as unknown as ISessions,
      (view) => {
        if (ctx.layout.panelInfo.getSnapshot().activePanelId !== null) return;
        opened = { sequence: (opened?.sequence ?? 0) + 1, view };
        ctx.sidebarRight.openTabIn(view.session, kind, {
          params: { slot: view.slot, sequence: opened.sequence },
        });
        for (const fn of listeners) fn();
      },
    );
    return () => {
      stop();
      unregister();
    };
  });
  ctx.slots.inject("sidebar.panellist", () =>
    ctx.slots.register(
      {
        name: "sidebar.panellist",
        id: key,
        order: 20,
        label: () =>
          ctx.locale.getSnapshot().active.startsWith("zh")
            ? "问道助手"
            : "Wendao Companion",
      },
      ({ size }) => <WendaoIcon size={size} />,
    ),
  );
}
