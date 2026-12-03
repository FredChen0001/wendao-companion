// The host mounts multiple sessions. Only the conversation that contains our dock receives the palette.
export const chatStyle = `
[data-conversation-content]:has(.wd-chat-dock),
[data-phase]:has([data-conversation-content] .wd-chat-dock),
body[data-wendao-chat-style=custom] div:has(> [data-changes-hover-preview]) {
  color-scheme:dark;
  --dsw-alias-bg-base:#090c0d; --dsw-alias-bg-layer-1:#111718;
  --dsw-alias-label-primary:#ece8de; --dsw-alias-label-secondary:#c2bcb0; --dsw-alias-label-tertiary:#a49e91;
  --dsw-alias-label-caption:#9a9488; --dsw-alias-label-on-color:#211b10;
  --dsw-alias-card-fill:#19221f; --dsw-alias-card-fill-hover:#26332d; --dsw-alias-card-tile-fill:#293730;
  --dsw-alias-state-success-primary:#99dfb5; --dsw-alias-state-error-primary:#ffa8a0;
  --dsw-alias-file-diff-added-bg:#1a3326; --dsw-alias-file-diff-added-gutter:#172b21; --dsw-alias-file-diff-added-marker:#99dfb5;
  --dsw-alias-file-diff-deleted-bg:#392524; --dsw-alias-file-diff-deleted-gutter:#302020; --dsw-alias-file-diff-deleted-marker:#ffa8a0;
  --dsw-alias-code-diff-added:var(--dsw-alias-file-diff-added-bg); --dsw-alias-code-diff-deleted:var(--dsw-alias-file-diff-deleted-bg);
  --dsw-alias-border-l1:#222a29; --dsw-alias-border-l2:#303937; --dsw-alias-border-l3:#414a46;
  --dsw-alias-interactive-bg-hover:#232d2a; --dsw-alias-interactive-bg-hover-solid:#232d2a;
  --dsw-alias-button-info-fill:#c8a96a; --dsw-alias-button-info-hover:#e4c98a;
  --dsw-alias-state-business-primary:#79bcae; --dsw-specific-input-major:#111718;
  --dsw-specific-menu:#151b1c; --dsw-alias-scrollbar-thumb:#414a46;
  color:var(--dsw-alias-label-primary); background:#0d1112;
}
[data-conversation-content]:has(.wd-chat-dock) {
  --dsw-alias-button-floating-fill:#466d5f;
  --dsw-alias-button-floating-hover:#527969;
  background:radial-gradient(ellipse at 65% 0%,#63b6a711,transparent 57%),linear-gradient(#0e1314,#090c0d)
}
[data-conversation-content]:has(.wd-chat-dock) [data-message-bubble] {background:#29271f;border:1px solid #5e543e;border-radius:16px 16px 5px 16px;color:#eee5d2}
[data-conversation-content]:has(.wd-chat-dock) [data-composer-card] {background:#111718;border:1px solid #37423e;border-radius:16px;box-shadow:0 12px 38px #0004}
[data-conversation-content]:has(.wd-chat-dock) [data-composer-card]:focus-within {border-color:#658279}
@scope ([data-conversation-content]:has(.wd-chat-dock)) {
  [data-composer-card] button[aria-haspopup="listbox"]:has(+ input[type="file"]) {
    --dsw-specific-selector:#2b3d35;
    --dsw-alias-label-primary:#eef6ee;
    --dsw-alias-interactive-bg-hover-solid:#385246;
  }
  [data-composer-card] button[aria-haspopup="listbox"]:has(+ input[type="file"]):is(:focus-visible,[aria-expanded="true"]) {
    outline:2px solid #99d5ba; outline-offset:1px;
  }
  [data-trigger-menu] {
    --dsw-menu-surface-fill:#1a2421; --dsw-menu-backdrop-filter:none;
    --dsw-specific-menu:var(--dsw-menu-surface-fill);
    --dsw-alias-label-primary:#f1f5ed; --dsw-alias-label-tertiary:#c4d0c6;
    --dsw-alias-label-caption:#d4e0d5; --dsw-alias-menu-icon:#a9d8c3;
    --dsw-alias-interactive-bg-hover:#34493f; --dsw-alias-border-l1:#4a5e53;
    --dsw-alias-scrollbar-bg-l2:#56685d; --dsw-alias-scrollbar-hover-l2:#899d8e;
    --dsw-alias-bg-skeleton:#48594f;
    outline:1px solid var(--dsw-alias-border-l1);
  }
  [data-trigger-menu] [role="option"][aria-selected="true"] {box-shadow:inset 3px 0 #99d5ba}
}
/* DSH mounts the plus button's tooltip directly under body. */
body[data-wendao-chat-style="custom"]:has([data-composer-card] button[aria-haspopup="listbox"]:is(:hover,:focus-visible) + input[type="file"]) > [role="tooltip"][data-portal][data-side="top"] {
  --dsw-alias-tooltip-bg:#24332c; --dsw-alias-tooltip-label:#f1f5ed;
  outline:1px solid #52695b;
}
[data-conversation-content]:has(.wd-chat-dock),
body[data-wendao-chat-style=custom] div:has(> [data-changes-hover-preview]) {
  --dsw-alias-markdown-inline-code:#25332f;
  --dsw-alias-markdown-code-block:#141c1a;
  --dsw-alias-markdown-code-block-banner:#202925;
  --dsw-alias-link:#9bd2c4;
  --shiki-foreground:#ece8de; --shiki-background:var(--dsw-alias-markdown-code-block);
  --shiki-token-constant:#91c7ef; --shiki-token-string:#a7d8ac; --shiki-token-comment:#a1ada7;
  --shiki-token-keyword:#e5a5c2; --shiki-token-parameter:#edbd89; --shiki-token-function:#c6b6ed;
  --shiki-token-string-expression:#a7d8ac; --shiki-token-punctuation:#c2c7be; --shiki-token-link:#9bd2c4;
}
[data-conversation-content]:has(.wd-chat-dock) :not(pre) > code {color:#e1f2ea}
[data-conversation-content]:has(.wd-chat-dock) a code {color:var(--dsw-alias-link)}
[data-content-phase="hero"] [data-composer-seat] :has(> [data-slot="conversation.input.dock"] .wd-chat-dock) > :first-child:has([data-slot="conversation.hero.brand.mark"]) {display:none}
.wd-chat-dock,.wd-tool-card {font-family:Inter,"Segoe UI","Microsoft YaHei",sans-serif;box-sizing:border-box}
.wd-chat-dock,.wd-suggestion-dock {width:calc(100% - 32px);max-width:var(--dsh-composer-card-max-width,760px);margin:0 auto 9px;min-width:0}
.wd-chat-build {display:inline-flex;align-items:center;gap:6px;padding:3px 9px 3px 5px;border:1px solid #426455;border-radius:7px;background:#192822;color:#bce4d7;font:600 12px/1.4 "Segoe UI","Microsoft YaHei",sans-serif;cursor:pointer;white-space:nowrap}
.wd-chat-controls,.wd-chat-controls label {display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.wd-chat-controls {gap:10px}
.wd-chat-controls label {font:12px/1.4 "Segoe UI","Microsoft YaHei",sans-serif;color:var(--dsw-alias-label-secondary)}
.wd-chat-controls select {font:inherit;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l3);border-radius:6px;padding:4px;cursor:pointer}
@container (max-width:550px) { .wd-chat-controls label > span {display:none} .wd-chat-controls {gap:4px} }
.wd-chat-controls select:focus-visible {outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.wd-chat-controls [role=alert] {color:var(--dsw-alias-state-error-primary);font-size:12px}
[data-phase]:not(:has(.wd-chat-dock)) .wd-chat-controls .wd-chat-build {background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l3)}
.wd-chat-build:hover {background:#263c33;border-color:#79a996}
.wd-chat-build-icon {display:grid;place-items:center;width:19px;height:19px;border-radius:4px;background:#a0cdbb;color:#183029;font:bold 13px/1 Georgia,serif}
.wd-chat-welcome {display:none}
[data-content-phase=hero] .wd-chat-welcome {display:block}
[data-content-phase]:not([data-content-phase=hero]) .wd-chat-dock:not(:has(.wd-chat-suggestions)) {display:none}
[data-conversation-content]:has(.wd-chat-dock) [data-slot="conversation.chat.flow"] :is(h1,h2,h3) {color:#e4c98a}
[data-conversation-content]:has(.wd-chat-dock) [data-slot="conversation.chat.flow"] a {color:#9bd2c4}
.wd-chat-welcome h2 {margin:0 0 16px;color:#eee5d2;font:600 clamp(25px,3.2vw,38px)/1.25 Georgia,"Songti SC",SimSun,serif;letter-spacing:.035em}
.wd-chat-icon {width:17px;height:17px;flex:none}
.wd-chat-suggestions {display:flex;align-items:center;flex-wrap:wrap;gap:6px;color:var(--dsw-alias-label-primary);font:13px/1.5 "Segoe UI","Microsoft YaHei",sans-serif}
.wd-suggestion-label {color:var(--dsw-alias-state-business-primary);font-weight:600;margin-inline-end:3px}
.wd-chat-suggestions button {max-width:100%;overflow-wrap:anywhere;text-align:start;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-1);color:inherit;border-radius:14px;padding:3px 10px;cursor:pointer;font:inherit}
.wd-chat-suggestions button:hover:not(:disabled) {background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-state-business-primary)}
.wd-chat-suggestions button:disabled {opacity:.55;cursor:default}
.wd-chat-suggestions button:focus-visible {outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.wd-chat-build:focus-visible,.wd-tool-card :focus-visible {outline:2px solid #e4c98a;outline-offset:2px}
.wd-tool-head {font:inherit;color:inherit}
@scope ([data-conversation-content]:has(.wd-chat-dock)) {
.wd-tool-card {border:1px solid #34403b;border-left:3px solid #648c80;background:#121819;color:#ece8de;border-radius:9px;max-width:100%;margin:5px 0;overflow:hidden;font-size:13px}
.wd-tool-card[data-failed=true] {border-left-color:#d47b72}
.wd-tool-head {width:100%;display:flex;align-items:center;gap:9px;text-align:left;background:transparent;border:0;color:#93c6b9;padding:9px 13px;cursor:pointer;font:inherit}
.wd-tool-head strong {color:#e2c58e;font-weight:600}
.wd-tool-state {margin-inline-start:auto;color:#a8ada4;font-size:11px}
.wd-tool-card[data-failed=true] .wd-tool-state {color:#f4a69a}
.wd-tool-data {padding:0 14px 11px;display:grid;gap:6px;overflow-wrap:anywhere}
.wd-tool-data p {margin:0;white-space:pre-line}
.wd-tool-data dl {display:flex;flex-wrap:wrap;gap:8px 22px;margin:0}
.wd-tool-data dt {color:#a8ada4;font-size:11px}.wd-tool-data dd {margin:2px 0 0;font-weight:600;font-variant-numeric:tabular-nums}
.wd-tool-link {justify-self:start;color:#a3d8c9;text-decoration:underline;text-underline-offset:3px}
.wd-tool-card pre {background:#0c1111;color:#c5c4ba;padding:10px 13px;border-top:1px solid #303937;max-height:250px;overflow:auto;margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.5 Consolas,monospace}
}
.wd-inspect {margin:8px 13px;color:inherit;background:transparent;border:1px solid currentColor;border-radius:5px;padding:4px 8px;cursor:pointer}
`;
