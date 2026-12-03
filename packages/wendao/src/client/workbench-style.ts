// Embedded in the client module so Desktop needs no separate CSS asset.
export const benchStyle = `
.wd-bench {
  --gold:#dec48a; --text:#e7ebe5; --muted:#abb7b1; --line:#394641; --card:#17221f;
  color-scheme:dark; color:var(--text); background:radial-gradient(ellipse at top right,#25332c 0,transparent 48%),#101715;
  font:14px/1.55 "Segoe UI","Microsoft YaHei UI",sans-serif; height:100%; width:100%; min-width:0; overflow:auto;
}
.wd-bench *, .wd-bench {box-sizing:border-box}
.wd-bench .wd-shell {max-width:1050px;margin:0 auto;padding:clamp(16px,3vw,40px)}
.wd-bench h1,.wd-bench h2,.wd-bench h3,.wd-bench h4,.wd-bench p,.wd-bench dl,.wd-bench dd {margin:0}
.wd-bench h1,.wd-bench h2,.wd-bench h3 {font-family:Georgia,"Songti SC",SimSun,serif}
.wd-bench h1 {font-size:20px;color:var(--gold);letter-spacing:.08em}
.wd-bench h2 {font-size:clamp(24px,4vw,38px);font-weight:500}
.wd-bench h3 {font-size:clamp(22px,3vw,30px);font-weight:500;color:#f2e5ca}
.wd-bench h4 {font-size:14px;color:var(--gold);font-weight:600;margin-bottom:12px}
.wd-bench small,.wd-bench dt,.wd-bench label,.wd-sheet-head p {color:var(--muted)}
.wd-bench button,.wd-bench input,.wd-bench select,.wd-bench textarea {font:inherit}
.wd-bench button {color:var(--text);border:1px solid #48574d;border-radius:6px;background:#202b26;padding:6px 13px;cursor:pointer}
.wd-bench button:hover:not(:disabled),.wd-bench button[aria-expanded=true] {background:#344137;border-color:#aa9569}
.wd-bench button:disabled {opacity:.48;cursor:default}
.wd-bench :focus-visible {outline:2px solid var(--gold);outline-offset:2px}
.wd-bench input,.wd-bench textarea,.wd-bench select {border:1px solid #48574d;background:#111b18;color:var(--text);border-radius:5px;padding:7px 10px;min-width:0;max-width:100%}
.wd-bench textarea {resize:vertical;min-height:90px;width:100%;font-family:Consolas,monospace}
.wd-bench fieldset {min-width:0;margin:0;border:0}
.wd-header,.wd-sheet-head {display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.wd-header {border-bottom:1px solid var(--line)}
.wd-header nav,.wd-row,.wd-actions {display:flex;gap:8px;flex-wrap:wrap}
.wd-header nav {margin-top:12px}
.wd-header nav button {background:transparent;border:0;border-radius:0;border-bottom:2px solid transparent;color:var(--muted);padding:7px 8px}
.wd-header nav button[aria-pressed=true] {color:var(--gold);border-bottom-color:var(--gold)}
.wd-session {display:flex;gap:10px;align-items:center;margin:16px 0 20px;font-size:12px}
.wd-session select {max-width:min(75%,420px)}
.wd-heading {display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:10px 0 12px}
.wd-heading h2 {margin-right:auto}
.wd-language {display:inline-flex;gap:2px;align-items:center;padding:2px;background:#111916;border:1px solid var(--line);border-radius:6px}
.wd-language button {background:transparent;border:0;font-size:12px;padding:3px 6px}
.wd-language button[aria-pressed=true] {background:#384136;color:var(--gold)}
aside.wd-bench .wd-shell {padding:12px}
.wd-overview-head,.wd-detail-nav {display:flex;align-items:center;flex-wrap:wrap;gap:12px;margin:18px 0 12px}
.wd-overview-head h3 {font-family:inherit;font-size:16px;font-weight:600}
.wd-overview-head button,.wd-detail-nav button+button {margin-left:auto}
.wd-detail-nav {position:sticky;top:0;z-index:2;background:#121b18;border-bottom:1px solid var(--line);padding:6px 0}
.wd-detail-nav button:first-child {background:transparent;color:var(--gold);border-color:transparent;padding-left:0}
.wd-slot-grid {display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,238px),1fr));gap:12px}
.wd-slot-wrap {display:flex;flex-direction:column;align-items:stretch;gap:4px;min-width:0}
.wd-slot-wrap>.wd-slot-card {flex:1}
.wd-slot-wrap>.wd-delete {align-self:flex-end}
.wd-slot-wrap button.wd-delete {background:transparent;border-color:transparent;color:#e6a79e;font-size:12px}
.wd-delete-confirm {display:flex;flex-wrap:wrap;align-items:center;gap:5px;padding:6px;font-size:12px}
.wd-delete-confirm span {width:100%;color:#e6b7ac}
.wd-main-skill {display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:16px}
.wd-main-skill select {flex:0 1 320px}
.wd-bench .wd-slot-card {display:flex;min-width:0;min-height:154px;flex-direction:column;align-items:stretch;text-align:left;padding:16px 18px;background:var(--card);border:1px solid var(--line);border-top:2px solid #ab925f;overflow-wrap:anywhere}
.wd-slot-top {display:flex;align-items:center;justify-content:space-between;color:var(--gold);font-size:12px}
.wd-slot-card strong {font-size:20px;font-weight:600;color:#f2e5ca;margin-top:12px}
.wd-slot-meta,.wd-slot-card small {color:var(--muted);font-size:12px}
.wd-slot-stats {display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:auto;padding-top:12px;color:var(--muted);font-size:12px}
.wd-slot-stats b {color:var(--text);font-variant-numeric:tabular-nums}
.wd-bench .wd-slot-card[data-empty=true] {background:#121b18;border:1px dashed #536057}
.wd-slot-card[data-empty=true] strong {color:var(--muted);font-size:18px}
.wd-sheet {padding:clamp(14px,2.5vw,26px);border:1px solid var(--line);border-top:2px solid #a28b59;border-radius:10px;background:var(--card);box-shadow:0 8px 22px #0002}
.wd-sheet-head {align-items:center}
.wd-sheet-head small {font-size:12px;color:var(--gold)}
.wd-stats,.wd-detail-grid {display:grid;gap:12px;margin-top:18px;grid-template-columns:repeat(auto-fit,minmax(min(100%,205px),1fr))}
.wd-stats section,.wd-detail-grid section {padding:14px;border-radius:7px;background:#101916;border:1px solid var(--line);min-width:0}
.wd-stats dl>div {display:flex;align-items:baseline;justify-content:space-between;gap:6px;padding:4px 0}
.wd-stats dd {font-variant-numeric:tabular-nums;text-align:right;font-weight:600}
.wd-stats section:first-child dl>div:first-child dd {font-size:clamp(18px,2vw,26px);color:#f0d798;line-height:1.2}
.wd-stats dd small {display:block;font-size:11px}
.wd-bench .wd-up {color:#93cbae}.wd-bench .wd-down {color:#eda793}
.wd-bench .wd-actions {border-top:1px solid var(--line);margin-top:17px;padding:15px 0 0}
.wd-copy-status {align-self:center;color:var(--gold)}
.wd-bench .wd-primary {background:#d9bd81;border-color:#d9bd81;color:#182019;font-weight:600}
.wd-bench .wd-primary:hover:not(:disabled) {background:#edd29b}
.wd-bench .wd-editor {display:grid;gap:12px;justify-items:start;background:#111a17;border:1px solid var(--line);border-radius:7px;padding:15px;margin-top:16px}
.wd-editor legend {color:var(--gold);padding:0 6px}
.wd-editor label {width:100%;display:grid;gap:4px;font-size:13px}
.wd-bench .wd-error,.wd-bench .wd-message {margin-top:12px;padding:8px 12px;background:#222f28;border-left:2px solid #839f85;overflow-wrap:anywhere}
.wd-bench .wd-error {background:#372521;border-color:#df9075;color:#f1c8ba}
.wd-detail-grid article,.wd-detail-grid section details,.wd-detail-grid .wd-missing-part {border-top:1px solid var(--line);padding:8px 0}
.wd-bench summary {cursor:pointer}
.wd-detail-grid section summary small {display:inline-block;min-width:70px}
.wd-detail-grid [data-rarity=unique] {color:#df9861}.wd-detail-grid [data-rarity=rare] {color:#e4d583}
.wd-gems {display:grid;gap:3px;margin-top:6px}
.wd-gems .wd-attribute {font-size:12px;background:#1c2924;border-radius:4px;padding:3px 6px;border:0}
.wd-attribute-lines {white-space:pre-line;overflow-wrap:anywhere;font-size:13px;line-height:1.5;color:var(--text)}
.wd-gems .wd-attribute-lines {padding:6px 10px}
.wd-bench .wd-item-facts {display:grid;grid-template-columns:auto minmax(0,1fr);gap:5px 12px;margin:8px 0 0;padding:8px 10px;background:#17231f;border-radius:4px;font-size:13px;overflow-wrap:anywhere}
.wd-gems .wd-active-gem {color:#9ad4c2}.wd-gems .wd-disabled {opacity:.6}
.wd-tree {margin:16px 0;padding:12px;border:1px solid var(--line);border-radius:8px;background:#101916}
.wd-tree header {display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}
.wd-tree-map {position:relative;margin:8px 0}
.wd-tree svg {display:block;width:100%;height:clamp(300px,55vh,650px);touch-action:none;user-select:none;cursor:grab;background:#090e0e;border-radius:6px}
.wd-tree circle[data-node] {cursor:pointer}
.wd-tree .wd-node-tip {position:absolute;z-index:1;display:grid;gap:5px;width:min(272px,calc(100% - 12px));padding:9px 12px;border:1px solid var(--line);border-radius:6px;background:#17231f;color:var(--text);overflow:auto;overflow-wrap:anywhere;pointer-events:none}
.wd-tree .wd-node-tip[data-pinned=true] {pointer-events:auto}
.wd-node-tip select {max-width:100%;min-width:0}
.wd-bench pre {white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.6 Consolas,monospace;color:#c8cec7}
@container (max-width:440px) {.wd-bench .wd-slot-card {min-height:112px}}
.wd-bench .wd-shell {container-type:inline-size}
`;
