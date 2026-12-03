import { createContext, useContext } from "react";

export type Language = "zh" | "en";
export const BuildLanguage = createContext<{
  language: Language;
  select: (language: Language) => void;
}>({
  language: "zh",
  select: () => {},
});
const english: Record<string, string> = {
  "天赋盘":"Passive tree", "查看天赋盘":"View passive tree", "收起天赋盘":"Hide passive tree",
  "定位已分配节点":"Fit allocated nodes", "放大":"Zoom in", "缩小":"Zoom out","重试":"Retry",
  "基石":"Keystones","核心天赋":"Notables","精通":"Masteries","正在读取天赋盘…":"Loading passive tree…",
  "已分配":"Allocated","未分配":"Unallocated","选择精通效果":"Select mastery effect",
  "退还节点及依赖分支":"Refund node and dependent branches","分配节点及所需路径":"Allocate node and path",
  "天赋已保存并重算":"Passives saved and recalculated","悬停查看天赋，点击节点可操作。拖动平移，滚轮缩放。":"Hover to inspect a passive. Select a node for actions. Drag to pan and scroll to zoom.",
  构筑: "Builds",
  构筑导航: "Build navigation",
  删除构筑: "Delete build",
  "删除此槽位及其修改历史？": "Delete this build and its revision history?",
  确认删除: "Confirm deletion",
  取消: "Cancel",
  "计算 DPS 的主技能": "Main skill for DPS",
  选择主技能: "Select a main skill",
  主技能已保存并重算: "Main skill saved and DPS recalculated",
  无可显示属性: "No attributes available",
  物品名称: "Item name",
  物品类型: "Item type",
  基底: "Base type",
  属性: "Stats",
  品质: "Quality",
  返回构筑总览: "All builds",
  构筑总览: "Build overview",
  已使用: "Occupied",
  刷新: "Refresh",
  "正在读取槽位…": "Loading slots…",
  无法读取槽位列表: "Could not load build slots",
  已保存的构筑: "Saved build",
  "来自已保存的 PoB 构筑": "From saved PoB build",
  "我的 Build": "My Build",
  问道助手: "Wendao Companion",
  问道功能: "Wendao tools",
  返回对话: "Return to chat",
  工作区: "Workspace",
  选择工作区: "Select a workspace",
  "请在所选工作区打开一个主会话。": "Open a main session in the selected workspace.",
  选择主会话: "Select a main session",
  "请选择工作区主会话以读取构筑。":
    "Select a workspace session to read a build.",
  构筑槽位: "Build slot",
  槽位: "Slot",
  导入构筑: "Import build",
  空槽位: "Empty slot",
  构筑概览: "Build overview",
  等级: "Level",
  刷新指标: "Refresh stats",
  "正在读取或计算构筑…": "Reading or calculating build…",
  输出: "Offence",
  "总 DPS": "Total DPS",
  "合并 DPS": "Combined DPS",
  "完整 DPS": "Full DPS",
  防御: "Defence",
  生命: "Life",
  能量护盾: "Energy shield",
  有效血池: "Effective hit pool",
  物理最大承伤: "Physical max hit",
  抗性: "Resistances",
  火焰: "Fire",
  冰霜: "Cold",
  闪电: "Lightning",
  混沌: "Chaos",
  变更前: "Before",
  "复制 PoB 分享码": "Copy PoB share code",
  "分享码复制失败": "Could not copy the PoB code",
  "PoB 分享码已复制到剪贴板": "PoB share code copied to clipboard",
  "PoB 分享码": "PoB share code",
  导入槽位: "Import into slot",
  已导入构筑: "Build imported",
  技能组: "Skill group",
  主技能组: "Main skill group",
  装备: "Equipment",
  未读取到组件: "No component returned",
  柳条人组件: "Wickerman Components",
  头部: "Head",
  躯干: "Torso",
  上肢: "Upper Limb",
  下肢: "Lower Limb",
  并排查看: "Open beside chat",
  显示语言: "Display language",
  查看原文: "Original text",
  "词典不可用，部分名称显示原文。":
    "Dictionary unavailable. Some terms are shown in their original language.",
  无法显示构筑面板: "Could not display the build panel",
};
export function useBuildText() {
  const { language } = useContext(BuildLanguage);
  return (label: string) =>
    language === "en" ? (english[label] ?? label) : label;
}
export function LanguageButtons() {
  const { language, select } = useContext(BuildLanguage);
  const t = useBuildText();
  return (
    <div className="wd-language" role="group" aria-label={t("显示语言")}>
      {(["zh", "en"] as const).map((key) => (
        <button
          key={key}
          aria-pressed={key === language}
          onClick={() => select(key)}
        >
          {key === "zh" ? "中文" : "English"}
        </button>
      ))}
    </div>
  );
}
