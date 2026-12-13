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
html[data-be-mode="locked"], html[data-be-mode="locked"] * { cursor: not-allowed !important; }
`;

/** Styles for the editor's own interface, which lives in a shadow root. */
export const css = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  pointer-events: none;
  --bg: #17181c;
  --bg-raised: #23252b;
  --bg-hover: #2d3038;
  --line: rgba(255,255,255,.1);
  --text: #f4f5f7;
  --muted: #a2a7b3;
  --accent: #7c6cff;
  --pending: #f5a524;
  --sent: #4c9aff;
  --done: #34c27a;
  --bad: #f2555a;
  font: 13px/1.4 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: var(--text);
  -webkit-font-smoothing: antialiased;
}
* { box-sizing: border-box; }
button { font: inherit; color: inherit; background: none; border: 0; padding: 0; margin: 0; cursor: pointer; }
button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
svg { width: 16px; height: 16px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }

.outline {
  position: fixed; left: 0; top: 0; pointer-events: none; border-radius: 5px;
  box-shadow: 0 0 0 1.5px var(--accent); opacity: 0; transition: opacity .1s;
}
.outline.on { opacity: 1; }
.outline.hover { box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--accent) 70%, transparent); background: color-mix(in srgb, var(--accent) 7%, transparent); }
.outline.hover.locked { box-shadow: 0 0 0 1.5px rgba(140,140,150,.8); background: rgba(140,140,150,.08); }
.outline.active { box-shadow: 0 0 0 2px var(--accent), 0 0 0 5px color-mix(in srgb, var(--accent) 22%, transparent); }
.outline.added { box-shadow: 0 0 0 2px var(--done), 0 0 0 5px color-mix(in srgb, var(--done) 22%, transparent); }

.tag {
  position: fixed; left: 0; top: 0; pointer-events: none; white-space: nowrap;
  padding: 2px 7px; border-radius: 5px; background: var(--accent); color: #fff;
  font-size: 11px; font-weight: 600; letter-spacing: .01em; opacity: 0; transition: opacity .1s;
  display: flex; align-items: center; gap: 4px; max-width: 70vw; overflow: hidden; text-overflow: ellipsis;
}
.tag.on { opacity: 1; }
.tag.locked { background: #6b6f7b; }
.tag svg { width: 12px; height: 12px; }

.badge {
  position: fixed; left: 0; top: 0; pointer-events: auto;
  height: 20px; min-width: 20px; padding: 0 3px; border-radius: 10px;
  display: flex; align-items: center; justify-content: center; gap: 4px;
  background: var(--bg); color: #fff; box-shadow: 0 0 0 1.5px var(--tone), 0 2px 8px rgba(0,0,0,.28);
  font-size: 11px; font-weight: 600; white-space: nowrap;
  transition: transform .12s ease-out;
  --tone: var(--pending);
}
.badge:hover { transform-origin: center; filter: brightness(1.15); }
.badge[data-status="sent"], .badge[data-status="working"], .badge[data-status="applied"] { --tone: var(--sent); }
.badge[data-status="landed"] { --tone: var(--done); }
.badge[data-status="failed"], .badge[data-status="mismatch"] { --tone: var(--bad); }
.badge .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--tone); }
.badge[data-status="sent"] .dot { animation: pulse 1.4s ease-in-out infinite; }
.badge svg { width: 12px; height: 12px; color: var(--tone); stroke-width: 2; }
.badge .label { padding: 0 5px 0 2px; max-width: 220px; overflow: hidden; text-overflow: ellipsis; color: var(--text); font-weight: 500; }
.badge .label s { color: var(--muted); }
.spinner { width: 10px; height: 10px; border-radius: 50%; border: 2px solid color-mix(in srgb, var(--tone) 30%, transparent); border-top-color: var(--tone); animation: spin .7s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }

.surface {
  position: fixed; left: 0; top: 0; pointer-events: auto;
  background: var(--bg); border: 1px solid var(--line); border-radius: 10px;
  box-shadow: 0 8px 30px rgba(0,0,0,.35), 0 1px 3px rgba(0,0,0,.3);
}

.toolbar { display: none; align-items: center; gap: 2px; padding: 4px; }
.toolbar.on { display: flex; animation: rise .12s ease-out; }
.toolbar .info { padding: 0 8px 0 6px; color: var(--muted); font-size: 12px; white-space: nowrap; max-width: 300px; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: 5px; }
.toolbar .info strong { color: var(--pending); font-weight: 600; }
.tool {
  height: 28px; min-width: 28px; padding: 0 6px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  color: var(--text); font-size: 12px; font-weight: 500; white-space: nowrap;
}
.tool:hover { background: var(--bg-hover); }
.tool:active { transform: scale(.96); }
.tool[disabled] { opacity: .4; pointer-events: none; }
.tool.b { font-weight: 800; font-size: 13px; }
.tool.i { font-style: italic; font-family: ui-serif, Georgia, serif; font-size: 14px; }
.tool.primary { background: var(--accent); color: #fff; padding: 0 10px; }
.tool.primary:hover { filter: brightness(1.1); background: var(--accent); }
.tool.danger:hover { color: var(--bad); }
.sep { width: 1px; height: 18px; background: var(--line); margin: 0 3px; flex: none; }
kbd { font: 11px ui-sans-serif, system-ui, sans-serif; color: inherit; opacity: .65; }

.popover { display: none; width: 320px; padding: 12px; }
.popover.on { display: block; animation: rise .12s ease-out; }
.popover h4 { margin: 0 0 8px; font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 7px; }
.popover h4 .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--tone, var(--pending)); flex: none; }
.popover p { margin: 0 0 8px; color: var(--muted); font-size: 12px; }
.popover .meta { color: var(--muted); font-size: 12px; margin: 8px 0 0; display: flex; flex-direction: column; gap: 3px; }
.popover .meta code { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--text); word-break: break-all; }
.popover .warn { color: var(--pending); }
.popover .error { color: var(--bad); }
.compare { background: var(--bg-raised); border-radius: 7px; padding: 8px 10px; font-size: 13px; line-height: 1.5; max-height: 180px; overflow: auto; word-break: break-word; }
.compare + .compare { margin-top: 6px; }
.compare .cap { display: block; font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); margin-bottom: 2px; }
.compare del { color: #ff9c9f; background: rgba(242,85,90,.16); text-decoration: line-through; border-radius: 2px; }
.compare ins { color: #8be3b3; background: rgba(52,194,122,.16); text-decoration: none; border-radius: 2px; }
.actions { display: flex; gap: 6px; margin-top: 12px; justify-content: flex-end; align-items: center; }
.actions .grow { flex: 1; }
.btn { height: 28px; padding: 0 10px; border-radius: 6px; background: var(--bg-raised); font-size: 12px; font-weight: 500; display: inline-flex; align-items: center; gap: 6px; }
.btn:hover { background: var(--bg-hover); }
.btn:active { transform: scale(.97); }
.btn.primary { background: var(--accent); color: #fff; }
.btn.primary:hover { filter: brightness(1.1); background: var(--accent); }
.btn.danger:hover { color: var(--bad); }
.btn[disabled] { opacity: .45; pointer-events: none; }
textarea, input[type="text"], input[type="url"] {
  width: 100%; font: inherit; color: var(--text); background: var(--bg-raised); border: 1px solid var(--line);
  border-radius: 7px; padding: 7px 9px; resize: none; outline: none;
}
textarea { min-height: 64px; display: block; }
textarea::placeholder, input::placeholder { color: #7d8290; }
.stepper { display: inline-flex; align-items: center; background: var(--bg-raised); border-radius: 6px; height: 28px; }
.stepper button { width: 24px; height: 28px; color: var(--muted); font-size: 15px; }
.stepper button:hover { color: var(--text); }
.stepper span { min-width: 18px; text-align: center; font-variant-numeric: tabular-nums; font-size: 12px; }
.options { display: flex; flex-direction: column; gap: 4px; margin-top: 10px; max-height: 260px; overflow: auto; }
.option { text-align: left; padding: 8px 10px; border-radius: 7px; background: var(--bg-raised); font-size: 13px; line-height: 1.45; }
.option:hover { background: var(--bg-hover); box-shadow: inset 0 0 0 1px var(--accent); }
.waiting { display: flex; align-items: center; gap: 8px; color: var(--muted); font-size: 12px; margin-top: 10px; --tone: var(--sent); }

.bar { left: 50%; top: auto; bottom: 16px; transform: translateX(-50%); display: flex; align-items: center; gap: 4px; padding: 5px; border-radius: 12px; }
.bar .tool { height: 30px; padding: 0 9px; border-radius: 8px; }
.bar .tool.toggle.on { background: color-mix(in srgb, var(--accent) 26%, transparent); color: #fff; }
.bar .count { font-variant-numeric: tabular-nums; }
.agent { display: inline-flex; align-items: center; gap: 6px; padding: 0 8px; color: var(--muted); font-size: 12px; white-space: nowrap; height: 30px; border-radius: 8px; }
.agent:hover { background: var(--bg-hover); }
.agent .dot { width: 7px; height: 7px; border-radius: 50%; background: #6b6f7b; }
.agent.ready .dot { background: var(--done); box-shadow: 0 0 0 3px color-mix(in srgb, var(--done) 25%, transparent); }
.agent.idle .dot { background: var(--pending); }

.panel { display: none; left: 50%; top: auto; bottom: 66px; transform: translateX(-50%); width: 400px; max-height: min(460px, 70vh); overflow: hidden; flex-direction: column; }
.panel.on { display: flex; animation: rise-center .12s ease-out; }
.panel header { padding: 10px 12px 8px; font-weight: 600; display: flex; align-items: center; gap: 8px; border-bottom: 1px solid var(--line); }
.panel header .grow { flex: 1; }
.panel .list { overflow: auto; padding: 4px; }
.panel .group { padding: 8px 8px 3px; font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
.row { width: 100%; display: flex; align-items: flex-start; gap: 9px; padding: 7px 8px; border-radius: 7px; text-align: left; }
.row:hover { background: var(--bg-hover); }
.row .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--tone); margin-top: 5px; flex: none; }
.row .what { flex: 1; min-width: 0; }
.row .what div { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row .what small { color: var(--muted); font-size: 11px; }
.row s { color: var(--muted); }
.empty { padding: 18px 12px; color: var(--muted); text-align: center; font-size: 12px; }
.help { padding: 10px 12px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; }
.help code { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--text); background: var(--bg-raised); padding: 1px 5px; border-radius: 4px; }

.toast { left: 50%; top: auto; bottom: 70px; transform: translateX(-50%); padding: 8px 12px; font-size: 12px; max-width: 440px; display: none; }
.toast.on { display: block; animation: rise-center .14s ease-out; }

[data-tone="pending"] { --tone: var(--pending); }
[data-tone="sent"], [data-tone="working"], [data-tone="applied"] { --tone: var(--sent); }
[data-tone="landed"] { --tone: var(--done); }
[data-tone="failed"], [data-tone="mismatch"] { --tone: var(--bad); }

@keyframes rise { from { opacity: 0; translate: 0 4px; } to { opacity: 1; translate: 0 0; } }
@keyframes rise-center { from { opacity: 0; translate: 0 6px; } to { opacity: 1; translate: 0 0; } }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01s !important; transition-duration: .01s !important; }
}
`;

const paths: Record<string, string> = {
  pencil: '<path d="M11.2 2.6l2.2 2.2L6 12.2l-2.8.6.6-2.8z"/>',
  link: '<path d="M6.6 9.4l2.8-2.8M7.2 4.6l.9-.9a2.6 2.6 0 013.7 3.7l-.9.9M8.8 11.4l-.9.9a2.6 2.6 0 01-3.7-3.7l.9-.9"/>',
  sparkle: '<path d="M7 2.5l1.3 3.2L11.5 7 8.3 8.3 7 11.5 5.7 8.3 2.5 7l3.2-1.3zM12.2 10.2l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5z"/>',
  note: '<path d="M2.8 3.2h10.4v7.4H8.2l-3 2.4v-2.4H2.8z"/>',
  copy: '<path d="M5.6 5.6h7.2v7.2H5.6zM3.2 10.4V3.2h7.2"/>',
  trash: '<path d="M3.2 4.6h9.6M6.4 4.6V3.2h3.2v1.4M4.8 4.6l.5 8.2h5.4l.5-8.2"/>',
  check: '<path d="M3.4 8.6l3 3 6.2-6.8"/>',
  x: '<path d="M4 4l8 8M12 4l-8 8"/>',
  send: '<path d="M13.4 2.6L2.6 6.6l4.4 2 2 4.4z"/>',
  lock: '<path d="M5.2 7.4V5.6a2.8 2.8 0 015.6 0v1.8M4 7.4h8v5.4H4z"/>',
  undo: '<path d="M5.4 3.6L2.6 6.4l2.8 2.8M3 6.4h6.2a3.4 3.4 0 010 6.8H7"/>',
  alert: '<path d="M8 4.4v4.4M8 11.4v.2"/>',
  up: '<path d="M4 10l4-4 4 4"/>',
  code: '<path d="M5.6 4.8L2.6 8l3 3.2M10.4 4.8l3 3.2-3 3.2"/>',
};

export function icon(name: keyof typeof paths | string): string {
  return `<svg viewBox="0 0 16 16" aria-hidden="true">${paths[name] ?? ''}</svg>`;
}
