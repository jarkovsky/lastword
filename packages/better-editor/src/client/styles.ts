/** Styles for the page itself: only what the editor's copies and locks need. */
export const pageCss = `
[data-be-hidden] { display: none !important; }
[data-be-clone][contenteditable="true"] { outline: none !important; cursor: text !important; }
[data-be-clone][contenteditable="true"] * { cursor: text !important; }
[data-be-locked] {
  background: repeating-linear-gradient(135deg, rgba(128,128,128,.22) 0 4px, rgba(128,128,128,.1) 4px 8px);
  border-radius: 3px;
  cursor: not-allowed !important;
  user-select: none;
  -webkit-user-select: none;
}
html[data-be-mode] a, html[data-be-mode] button, html[data-be-mode] [role="button"] { cursor: default; }
html[data-be-mode="text"], html[data-be-mode="text"] * { cursor: text !important; }
html[data-be-mode="pick"], html[data-be-mode="pick"] * { cursor: default !important; }
html[data-be-mode="note"], html[data-be-mode="note"] * { cursor: crosshair !important; }
html[data-be-mode="locked"], html[data-be-mode="locked"] * { cursor: not-allowed !important; }
`;

/**
 * Styles for the editor's own interface. One sheet is shared by the editor's
 * element and by every pin, each of which has a shadow root of its own.
 */
export const css = `
:host {
  all: initial;
  --bg: #ffffff;
  --bg-raised: #f4f4f5;
  --bg-hover: #ebebed;
  --line: rgba(15,15,20,.1);
  --text: #18181b;
  --muted: #71717a;
  --ink: #18181b;
  --ink-text: #ffffff;
  --accent: #2b7fff;
  --pending: #d97706;
  --sent: #2b7fff;
  --done: #16a34a;
  --bad: #dc2626;
  --shadow: 0 0 0 1px rgba(15,15,20,.08), 0 8px 28px rgba(15,15,20,.16), 0 2px 6px rgba(15,15,20,.08);
  font: 13px/1.4 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: var(--text);
  -webkit-font-smoothing: antialiased;
}
:host(better-editor-root) { position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; }
:host(better-editor-pin) { position: fixed; left: 0; top: 0; pointer-events: none; }
* { box-sizing: border-box; }
button { font: inherit; color: inherit; background: none; border: 0; padding: 0; margin: 0; cursor: pointer; }
button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
svg { width: 16px; height: 16px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }

.outline { pointer-events: none; border-radius: 4px; }
.outline.hover { outline: 1.5px dashed var(--accent); outline-offset: -1px; background: color-mix(in srgb, var(--accent) 6%, transparent); }
.outline.hover.locked { outline-color: #8e8e98; background: rgba(140,140,150,.08); }
.outline.active { outline: 1.5px solid var(--accent); outline-offset: -1px; box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 18%, transparent); }

.tag {
  pointer-events: none; white-space: nowrap; height: 20px; padding: 0 6px; border-radius: 4px; background: var(--accent); color: #fff;
  font-size: 11px; font-weight: 600; letter-spacing: .01em;
  display: flex; align-items: center; gap: 4px; max-width: 70vw; overflow: hidden; text-overflow: ellipsis;
}
.tag.locked { background: #6b6f7b; }
.tag svg { width: 12px; height: 12px; }

.marker {
  pointer-events: auto; height: 22px; min-width: 22px; padding: 0 5px; border-radius: 11px;
  display: flex; align-items: center; justify-content: center; gap: 3px;
  background: var(--bg); color: var(--tone);
  box-shadow: 0 0 0 1.5px var(--tone), 0 2px 8px rgba(15,15,20,.22);
  --tone: var(--pending);
}
.marker:hover { background: var(--bg-raised); }
.marker.open { background: var(--tone); color: #fff; }
.marker[data-covered] { visibility: hidden; }
.marker svg { width: 13px; height: 13px; stroke-width: 1.7; }
.marker[data-tone="sent"] { animation: pulse 1.4s ease-in-out infinite; }
.spinner { width: 11px; height: 11px; flex: none; border-radius: 50%; border: 2px solid color-mix(in srgb, currentColor 25%, transparent); border-top-color: currentColor; animation: spin .7s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .55; } }

.surface { pointer-events: auto; background: var(--bg); border-radius: 10px; box-shadow: var(--shadow); }

.toolbar { display: flex; align-items: center; gap: 2px; padding: 4px; white-space: nowrap; animation: rise .12s ease-out; }
.toolbar .info { padding: 0 8px 0 6px; color: var(--muted); font-size: 12px; max-width: 300px; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: 5px; }
.toolbar .info strong { color: var(--pending); font-weight: 600; }
.tool {
  height: 28px; min-width: 28px; padding: 0 6px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  color: var(--text); font-size: 12px; font-weight: 500; white-space: nowrap;
}
.tool:hover { background: var(--bg-hover); }
.tool:active { transform: scale(.96); }
.tool[disabled] { opacity: .35; pointer-events: none; }
.tool.primary { background: var(--ink); color: var(--ink-text); padding: 0 10px; }
.tool.primary:hover { background: #303036; }
.sep { width: 1px; height: 18px; background: var(--line); margin: 0 3px; flex: none; }
kbd { font: 11px ui-sans-serif, system-ui, sans-serif; color: inherit; opacity: .6; }

.popover { width: 320px; padding: 12px; animation: rise .12s ease-out; }
.popover h4 { margin: 0 0 8px; font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 7px; }
.popover p { margin: 0 0 8px; color: var(--muted); font-size: 12px; }
.popover .warn, .item .warn { color: var(--pending); }
.popover .error, .item .error { color: var(--bad); }
.quote { margin: 0 0 8px; padding: 2px 0 2px 8px; border-left: 2px solid var(--line); color: var(--muted); font-size: 12px; font-style: italic; }
.items { display: flex; flex-direction: column; max-height: min(420px, 60vh); overflow: auto; margin: -4px; padding: 4px; }
.item + .item { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line); }
.item .head { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; margin-bottom: 7px; color: var(--tone); }
.item .head svg { width: 14px; height: 14px; }
.item .head .state { color: var(--muted); font-weight: 500; }
.item .meta { color: var(--muted); font-size: 12px; margin: 7px 0 0; display: flex; flex-direction: column; gap: 3px; }
.compare { background: var(--bg-raised); border-radius: 7px; padding: 7px 9px; font-size: 13px; line-height: 1.5; max-height: 160px; overflow: auto; word-break: break-word; }
.compare + .compare { margin-top: 5px; }
.compare .cap { display: block; font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); margin-bottom: 2px; }
.compare del { color: #b42318; background: rgba(220,38,38,.12); text-decoration: line-through; border-radius: 2px; }
.compare ins { color: #0f7a37; background: rgba(22,163,74,.14); text-decoration: none; border-radius: 2px; }
.reply { margin-top: 7px; padding: 7px 9px; border-radius: 7px; background: color-mix(in srgb, var(--accent) 8%, var(--bg)); font-size: 12px; line-height: 1.45; }
.reply .cap { display: block; font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); margin-bottom: 2px; }
.actions { display: flex; gap: 6px; margin-top: 10px; justify-content: flex-end; align-items: center; }
.actions .grow, .grow { flex: 1; }
.foot { display: flex; margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--line); }
.btn { height: 28px; padding: 0 10px; border-radius: 6px; background: var(--bg-raised); font-size: 12px; font-weight: 500; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.btn:hover { background: var(--bg-hover); }
.btn:active { transform: scale(.97); }
.btn.primary { background: var(--ink); color: var(--ink-text); }
.btn.primary:hover { background: #303036; }
.btn.quiet { background: none; color: var(--muted); padding: 0 6px; }
.btn.quiet:hover { color: var(--text); background: var(--bg-hover); }
.btn.danger:hover { color: var(--bad); }
.btn[disabled] { opacity: .4; pointer-events: none; }
.btn svg { width: 14px; height: 14px; }
textarea, input[type="text"] {
  width: 100%; font: inherit; color: var(--text); background: var(--bg); border: 1px solid var(--line);
  border-radius: 7px; padding: 7px 9px; resize: none; outline: none;
}
textarea:focus, input[type="text"]:focus { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 16%, transparent); }
textarea { min-height: 64px; display: block; }
textarea::placeholder, input::placeholder { color: #a1a1aa; }
select { font: inherit; font-size: 12px; color: var(--text); background: var(--bg-raised); border: 0; border-radius: 6px; height: 26px; padding: 0 6px; }
.stepper { display: inline-flex; align-items: center; background: var(--bg-raised); border-radius: 6px; height: 28px; }
.stepper button { width: 22px; height: 28px; color: var(--muted); font-size: 15px; }
.stepper button:hover { color: var(--text); }
.stepper span { min-width: 16px; text-align: center; font-variant-numeric: tabular-nums; font-size: 12px; }

.wordings { padding: 4px; min-width: 300px; max-width: 420px; animation: rise .12s ease-out; }
.wordings .row1 { display: flex; align-items: center; gap: 2px; }
.wordings .where { min-width: 74px; text-align: center; font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; padding: 0 4px; }
.wordings .state { display: flex; align-items: center; gap: 7px; color: var(--muted); font-size: 12px; padding: 0 8px; white-space: normal; min-height: 28px; }
.wordings .state.error { color: var(--bad); }
.wordings .row2 { display: flex; align-items: center; gap: 4px; margin-top: 4px; padding-top: 4px; border-top: 1px solid var(--line); }
.wordings input[type="text"] { height: 28px; padding: 0 8px; border-color: transparent; background: var(--bg-raised); font-size: 12px; }

.bar { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); display: flex; align-items: center; gap: 3px; padding: 5px; border-radius: 12px; z-index: 100; white-space: nowrap; }
.bar .tool { height: 30px; padding: 0 9px; border-radius: 8px; }
.bar .tool.toggle.on { background: var(--ink); color: var(--ink-text); }
.bar .count { font-variant-numeric: tabular-nums; }
.agent { display: inline-flex; align-items: center; gap: 7px; padding: 0 9px; color: var(--muted); font-size: 12px; white-space: nowrap; height: 30px; border-radius: 8px; max-width: 300px; }
.agent span.text { overflow: hidden; text-overflow: ellipsis; }
.agent:hover { background: var(--bg-hover); }
.agent .dot { width: 7px; height: 7px; border-radius: 50%; background: #a1a1aa; flex: none; }
.agent.ready .dot { background: var(--done); box-shadow: 0 0 0 3px color-mix(in srgb, var(--done) 22%, transparent); }
.agent.idle .dot { background: var(--pending); }
.agent.busy { color: var(--text); }

.panel { position: fixed; left: 50%; bottom: 66px; transform: translateX(-50%); width: 420px; height: min(480px, 72vh); overflow: hidden; display: none; flex-direction: column; z-index: 99; }
.panel.on { display: flex; animation: rise .12s ease-out; }
.tabs { display: flex; align-items: center; gap: 2px; padding: 6px 6px 0; }
.tab { height: 30px; padding: 0 10px; border-radius: 7px 7px 0 0; font-size: 12px; font-weight: 600; color: var(--muted); display: inline-flex; align-items: center; gap: 6px; border-bottom: 2px solid transparent; }
.tab:hover { color: var(--text); }
.tab.on { color: var(--text); border-bottom-color: var(--ink); }
.tab .n { font-weight: 500; color: var(--muted); font-variant-numeric: tabular-nums; }
.pane { flex: 1; min-height: 0; display: flex; flex-direction: column; border-top: 1px solid var(--line); }
.pane .top { display: flex; align-items: center; gap: 6px; padding: 8px 10px; font-size: 12px; color: var(--muted); border-bottom: 1px solid var(--line); min-height: 44px; }
.pane .top b { color: var(--text); font-weight: 600; }
.list { overflow: auto; padding: 4px; flex: 1; min-height: 0; }
.group { display: flex; align-items: center; gap: 6px; padding: 8px 8px 3px; font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
.group button { text-transform: none; letter-spacing: 0; font-size: 11px; font-weight: 500; color: var(--accent); }
.group button:hover { text-decoration: underline; }
.row { width: 100%; display: flex; align-items: flex-start; gap: 9px; padding: 7px 8px; border-radius: 7px; text-align: left; }
.row:hover { background: var(--bg-hover); }
.row > svg { width: 14px; height: 14px; margin-top: 2px; color: var(--tone); }
.row .what { flex: 1; min-width: 0; }
.row .what div { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row .what small { color: var(--muted); font-size: 11px; }
.row s { color: var(--muted); }
.empty { padding: 26px 16px; color: var(--muted); text-align: center; font-size: 12px; line-height: 1.5; }
.help { padding: 10px 12px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; line-height: 1.5; }
.help code, .empty code { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--text); background: var(--bg-raised); padding: 1px 5px; border-radius: 4px; }

.feed { flex: 1; min-height: 0; overflow: auto; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.line { font-size: 12px; line-height: 1.45; color: var(--muted); display: flex; gap: 7px; align-items: flex-start; }
.line svg { width: 13px; height: 13px; margin-top: 2px; }
.line.person { align-self: flex-end; max-width: 85%; background: var(--ink); color: var(--ink-text); padding: 6px 10px; border-radius: 12px 12px 3px 12px; font-size: 13px; margin-top: 4px; }
.line.say { align-self: flex-start; max-width: 92%; background: var(--bg-raised); color: var(--text); padding: 6px 10px; border-radius: 12px 12px 12px 3px; font-size: 13px; }
.line.done { color: var(--done); }
.line.failed { color: var(--bad); }
.line.now { color: var(--text); }
.composer { display: flex; align-items: flex-end; gap: 6px; padding: 8px 10px 10px; border-top: 1px solid var(--line); }
.composer textarea { min-height: 34px; max-height: 110px; height: 34px; }
.composer .btn { height: 34px; }
.switch { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text); cursor: pointer; user-select: none; }
.switch i { width: 26px; height: 15px; border-radius: 8px; background: #c8c8cf; position: relative; transition: background .12s; flex: none; }
.switch i::after { content: ""; position: absolute; left: 2px; top: 2px; width: 11px; height: 11px; border-radius: 50%; background: #fff; transition: transform .12s; }
.switch.on i { background: var(--ink); }
.switch.on i::after { transform: translateX(11px); }

.toast { position: fixed; left: 50%; bottom: 70px; transform: translateX(-50%); padding: 8px 12px; font-size: 12px; max-width: 440px; display: none; z-index: 101; background: var(--ink); color: var(--ink-text); }
.toast.on { display: block; animation: rise .14s ease-out; }

[data-tone="pending"] { --tone: var(--pending); }
[data-tone="sent"], [data-tone="working"], [data-tone="applied"] { --tone: var(--sent); }
[data-tone="landed"] { --tone: var(--done); }
[data-tone="failed"], [data-tone="mismatch"] { --tone: var(--bad); }

@keyframes rise { from { opacity: 0; translate: 0 4px; } to { opacity: 1; translate: 0 0; } }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01s !important; transition-duration: .01s !important; }
}
`;

const paths: Record<string, string> = {
  pencil: '<path d="M11.2 2.6l2.2 2.2L6 12.2l-2.8.6.6-2.8z"/>',
  sparkle: '<path d="M7 2.5l1.3 3.2L11.5 7 8.3 8.3 7 11.5 5.7 8.3 2.5 7l3.2-1.3zM12.2 10.2l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5z"/>',
  note: '<path d="M2.8 3.2h10.4v7.4H8.2l-3 2.4v-2.4H2.8z"/>',
  check: '<path d="M3.4 8.6l3 3 6.2-6.8"/>',
  x: '<path d="M4 4l8 8M12 4l-8 8"/>',
  send: '<path d="M13.4 2.6L2.6 6.6l4.4 2 2 4.4z"/>',
  lock: '<path d="M5.2 7.4V5.6a2.8 2.8 0 015.6 0v1.8M4 7.4h8v5.4H4z"/>',
  undo: '<path d="M5.4 3.6L2.6 6.4l2.8 2.8M3 6.4h6.2a3.4 3.4 0 010 6.8H7"/>',
  alert: '<path d="M8 4.4v4.4M8 11.4v.2"/>',
  up: '<path d="M4 10l4-4 4 4"/>',
  left: '<path d="M10 4L6 8l4 4"/>',
  right: '<path d="M6 4l4 4-4 4"/>',
  code: '<path d="M5.6 4.8L2.6 8l3 3.2M10.4 4.8l3 3.2-3 3.2"/>',
  stop: '<path d="M4.6 4.6h6.8v6.8H4.6z"/>',
  file: '<path d="M4.2 2.6h5l2.6 2.6v8.2H4.2zM9 2.8v2.6h2.6"/>',
  search: '<path d="M7.2 11.4a4.2 4.2 0 100-8.4 4.2 4.2 0 000 8.4zM10.4 10.4l3 3"/>',
};

export function icon(name: keyof typeof paths | string): string {
  return `<svg viewBox="0 0 16 16" aria-hidden="true">${paths[name] ?? ''}</svg>`;
}
