import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { SessionId } from "@deepseek-ai/dsh-session/types";
import { BuildLanguage, useBuildText } from "./build-language.tsx";

type Node = {
  id: number;
  x: number;
  y: number;
  t: string;
  n?: string;
  stats?: string[];
  options?: { id: number; stats?: string[] }[];
};
type Tree = {
  version: string;
  nodes: Node[];
  links: { a: number; b: number }[];
  allocated: number[];
  counts: { keystone: number; notable: number; mastery: number };
};
type Props = {
  sid: SessionId;
  slot: number;
  revision: string;
  busy: boolean;
  execute: (
    sid: SessionId,
    name: string,
    args: Record<string, unknown>,
  ) => Promise<string>;
  edit: (id: number, allocated: boolean, effect?: number) => void;
};
const radii: Record<string, number> = {
  Keystone: 84,
  Notable: 58,
  Mastery: 65,
  Socket: 58,
  ClassStart: 40,
  AscendClassStart: 40,
};
const colors: Record<string, string> = {
  Keystone: "#f4d68a",
  Notable: "#e8d98a",
  Mastery: "#8ad4d4",
  Socket: "#a89968",
};

export function PassiveTree({
  sid,
  slot,
  revision,
  busy,
  execute,
  edit,
}: Props) {
  const t = useBuildText();
  const { language } = useContext(BuildLanguage);
  const [loaded, setLoaded] = useState<{ revision: string; tree: Tree }>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [inspection, setInspection] = useState<{
    id: number; x: number; y: number; below: boolean; pinned: boolean;
  }>();
  const translations = useMemo(() => new Map<string, string>(), [sid, revision]);
  const [effect, setEffect] = useState<number>();
  const [names, setNames] = useState<Record<string, string>>({});
  const svg = useRef<SVGSVGElement>(null),
    group = useRef<SVGGElement>(null);
  const view = useRef({ s: 1, x: 0, y: 0 });
  const drag = useRef<{
    x: number;
    y: number;
    ox: number;
    oy: number;
    id?: number;
  } | null>(null);
  const tree = loaded?.tree;
  const fresh = loaded?.revision === revision;
  useEffect(() => {
    let live = true;
    setError("");
    execute(sid, "build_passive_tree_tool", { slot, revision, action: "read" })
      .then((text) => {
        const res = JSON.parse(text);
        if (
          res.revision !== revision ||
          !Array.isArray(res.tree?.nodes) ||
          !res.tree.nodes.length
        )
          throw Error("Empty or stale PoB passive tree");
        // Lua encodes an empty sequence as an object in some engine versions.
        if (!Array.isArray(res.tree.allocated)) res.tree.allocated = [];
        if (!Array.isArray(res.tree.links)) res.tree.links = [];
        if (live) setLoaded({ revision, tree: res.tree });
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [sid, slot, revision, execute, attempt]);
  const nodes = useMemo(
    () => new Map(tree?.nodes.map((n) => [n.id, n])),
    [tree],
  );
  const allocated = useMemo(() => new Set(tree?.allocated), [tree]);
  const node = inspection && nodes.get(inspection.id);
  function inspect(id: number, clientX: number, clientY: number, pinned: boolean) {
    const bounds = svg.current?.getBoundingClientRect();
    if (!bounds) return;
    const x = clientX - bounds.left, y = clientY - bounds.top;
    const below = y < bounds.height / 2;
    const width = Math.min(272, bounds.width - 12);
    const left = Math.max(6, Math.min(x + 12, bounds.width - width - 6));
    setInspection({id, x: left, y: below ? y + 12 : bounds.height - y + 12, below, pinned});
  }
  useEffect(() => {
    if (!inspection) return;
    function dismiss(e: KeyboardEvent) {
      if (e.key === "Escape") setInspection(undefined);
    }
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [!!inspection]);
  const stats = Array.isArray(node?.stats) ? node.stats : [];
  const options = Array.isArray(node?.options) ? node.options : [];
  useEffect(() => {
    let live = true;
    setNames({});
    setEffect(undefined);
    if (!node || language === "en") return;
    const terms = [
      node.n,
      ...(Array.isArray(node.stats) ? node.stats : []),
      ...(Array.isArray(node.options)
        ? node.options.flatMap((o) => (Array.isArray(o.stats) ? o.stats : []))
        : []),
    ];
    const words = [
      ...new Set(terms.filter((s): s is string => !!s && s.length <= 2000)),
    ];
    const missing = words.filter(word => !translations.has(word));
    const showNames = () => setNames(Object.fromEntries(words.map(word => [word, translations.get(word) ?? word])));
    showNames();
    if (!missing.length) return;
    // Skip nodes the pointer only crosses while moving across the tree.
    const timer = window.setTimeout(() => {
      void execute(sid, "translation_tool", {text: missing, target: "zh"}).then(text => {
        if (!live) return;
        const labels = JSON.parse(text).labels ?? {};
        for (const word of missing) translations.set(word, labels[word] ?? word);
        showNames();
      }).catch(() => { /* Display the original PoB text when the dictionary is unavailable. */ });
    }, 150);
    return () => { live = false; window.clearTimeout(timer); };
  }, [node, translations, language, sid, execute]);
  const draw = useCallback(() => {
    setInspection(undefined);
    const v = view.current;
    group.current?.setAttribute(
      "transform",
      `translate(${v.x},${v.y}) scale(${v.s})`,
    );
  }, []);
  const fit = useCallback(() => {
    const el = svg.current;
    if (!tree || !el) return;
    let subset = tree.nodes.filter((n) => allocated.has(n.id));
    if (!subset.length) subset = tree.nodes;
    const xs = subset.map((n) => n.x),
      ys = subset.map((n) => n.y);
    const x = Math.min(...xs),
      X = Math.max(...xs),
      y = Math.min(...ys),
      Y = Math.max(...ys);
    const s = Math.min(
      el.clientWidth / (X - x + 300),
      el.clientHeight / (Y - y + 300),
    );
    if (s <= 0) return;
    view.current = {
      s,
      x: (el.clientWidth - (x + X) * s) / 2,
      y: (el.clientHeight - (y + Y) * s) / 2,
    };
    draw();
  }, [tree, allocated, draw]);
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const resize = new ResizeObserver(fit);
    resize.observe(el);
    fit();
    return () => resize.disconnect();
  }, [fit]);
  const zoom = useCallback(
    (factor: number, x: number, y: number) => {
      const v = view.current;
      const s = Math.min(12, Math.max(0.002, v.s * factor));
      view.current = {
        s,
        x: x - ((x - v.x) * s) / v.s,
        y: y - ((y - v.y) * s) / v.s,
      };
      draw();
    },
    [draw],
  );
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    function wheel(e: WheelEvent) {
      e.preventDefault();
      const rect = el!.getBoundingClientRect();
      zoom(
        e.deltaY < 0 ? 1.2 : 1 / 1.2,
        e.clientX - rect.left,
        e.clientY - rect.top,
      );
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [zoom, !!tree]);
  const geometry = useMemo(
    () =>
      tree && (
        <>
          {tree.links.map((l) => {
            const a = nodes.get(l.a),
              b = nodes.get(l.b);
            if (!a || !b) return null;
            const lit = allocated.has(a.id) && allocated.has(b.id);
            return (
              <line
                key={a.id + "-" + b.id}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={lit ? "#c9a66b" : "#394741"}
                strokeWidth={lit ? 1.8 : 1}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
          {tree.nodes.map((n) => (
            <circle
              key={n.id}
              data-node={n.id}
              cx={n.x}
              cy={n.y}
              r={radii[n.t] ?? 36}
              fill={allocated.has(n.id) ? "#c9a66b" : "#111a18"}
              stroke={colors[n.t] ?? "#677771"}
              strokeWidth={7}
              aria-label={n.n || String(n.id)}
            />
          ))}
        </>
      ),
    [tree, nodes, allocated],
  );
  const label = (s: string) =>
    language === "zh" && Object.hasOwn(names, s) ? names[s] : s;
  return (
    <section className="wd-tree" aria-label={t("天赋盘")}>
      <header>
        <h4>{t("天赋盘")}</h4>
        {tree && (
          <small>
            {tree.version} · {t("基石")} {tree.counts.keystone} ·{" "}
            {t("核心天赋")} {tree.counts.notable} · {t("精通")}{" "}
            {tree.counts.mastery}
          </small>
        )}
      </header>
      {error && (
        <p className="wd-error" role="alert">
          {error}{" "}
          <button onClick={() => retry((n) => n + 1)}>{t("重试")}</button>
        </p>
      )}
      {!fresh && !error && (
        <p className="wd-message" role="status">
          {t("正在读取天赋盘…")}
        </p>
      )}
      {tree && (
        <>
          <div className="wd-row">
            {[1.25, 0.8].map((f) => (
              <button
                key={f}
                aria-label={t(f > 1 ? "放大" : "缩小")}
                onClick={() => {
                  const el = svg.current;
                  if (el) zoom(f, el.clientWidth / 2, el.clientHeight / 2);
                }}
              >
                {f > 1 ? "+" : "−"}
              </button>
            ))}
            <button onClick={fit}>{t("定位已分配节点")}</button>
          </div>
          <div className="wd-tree-map">
          <svg
            ref={svg}
            aria-label={t("天赋盘")}
            onPointerOver={(e) => {
              if (drag.current || e.pointerType === "touch") return;
              const id = (e.target as SVGElement).getAttribute("data-node");
              if (id !== null) {
                if (inspection?.id !== Number(id)) inspect(Number(id), e.clientX, e.clientY, false);
              } else if (!inspection?.pinned) setInspection(undefined);
            }}
            onPointerLeave={() => setInspection(current => current?.pinned ? current : undefined)}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const id = (e.target as SVGElement).getAttribute("data-node");
              drag.current = {
                x: e.clientX,
                y: e.clientY,
                ox: view.current.x,
                oy: view.current.y,
                id: id === null ? undefined : Number(id),
              };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
              view.current.x = d.ox + e.clientX - d.x;
              view.current.y = d.oy + e.clientY - d.y;
              draw();
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
            onPointerUp={(e) => {
              const d = drag.current;
              drag.current = null;
              if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4)
                if (d.id !== undefined) inspect(d.id, e.clientX, e.clientY, true);
                else setInspection(undefined);
            }}
          >
            <g ref={group}>
              {geometry}
              {node && (
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={(radii[node.t] ?? 36) + 16}
                  fill="none"
                  stroke="#99e6d0"
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
              )}
            </g>
          </svg>
          {node && inspection && (
            <article className="wd-node-tip" role={inspection.pinned ? "group" : "tooltip"}
              data-pinned={inspection.pinned} style={{
                left: inspection.x, [inspection.below ? "top" : "bottom"]: inspection.y,
                maxHeight: `calc(100% - ${inspection.y + 6}px)`,
              }}>
              <div><strong>{label(node.n ?? String(node.id))}</strong> · {t(allocated.has(node.id) ? "已分配" : "未分配")}</div>
              {stats.map((s, i) => (
                <div key={i}>{label(s)}</div>
              ))}
              {inspection.pinned && node.t === "Mastery" && !allocated.has(node.id) && (
                <select
                  aria-label={t("选择精通效果")}
                  value={effect ?? ""}
                  onChange={(e) =>
                    setEffect(Number(e.target.value) || undefined)
                  }
                >
                  <option value="">{t("选择精通效果")}</option>
                  {options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {Array.isArray(o.stats)
                        ? o.stats.map(label).join(" · ")
                        : o.id}
                    </option>
                  ))}
                </select>
              )}
              {inspection.pinned && node.t !== "ClassStart" && node.t !== "AscendClassStart" && (
                <button
                  disabled={
                    busy ||
                    !fresh ||
                    (node.t === "Mastery" && !allocated.has(node.id) && !effect)
                  }
                  onClick={() => edit(node.id, allocated.has(node.id), effect)}
                >
                  {t(
                    allocated.has(node.id)
                      ? "退还节点及依赖分支"
                      : "分配节点及所需路径",
                  )}
                </button>
              )}
            </article>
          )}
          </div>
          <small>{t("悬停查看天赋，点击节点可操作。拖动平移，滚轮缩放。")}</small>
        </>
      )}
    </section>
  );
}
