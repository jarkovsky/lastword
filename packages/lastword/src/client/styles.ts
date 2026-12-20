import { CLONE_ATTR, HIDDEN_ATTR, HOST_TAG, LOCKED_ATTR, MODE_ATTR, PEEK_ATTR, PIN_TAG, STAYS_ATTR, VEILED_ATTR } from './dom.js';

/** Styles for the page itself: only what the editor's copies and locks need. */
export const pageCss = `
[${HIDDEN_ATTR}] { display: none !important; }
[${VEILED_ATTR}] { opacity: 0 !important; transition: none !important; }
${HOST_TAG}[${PEEK_ATTR}] > ${PIN_TAG}:not([${STAYS_ATTR}]) { opacity: 0 !important; transition: none !important; }
[${CLONE_ATTR}][contenteditable="true"] { outline: none !important; cursor: text !important; }
[${CLONE_ATTR}][contenteditable="true"] * { cursor: text !important; }
[${LOCKED_ATTR}] {
  background: repeating-linear-gradient(135deg, rgba(128,128,128,.22) 0 4px, rgba(128,128,128,.1) 4px 8px);
  border-radius: 3px;
  cursor: not-allowed !important;
  user-select: none;
  -webkit-user-select: none;
}
html[${MODE_ATTR}] a, html[${MODE_ATTR}] button, html[${MODE_ATTR}] [role="button"] { cursor: default; }
html[${MODE_ATTR}="text"], html[${MODE_ATTR}="text"] * { cursor: text !important; }
html[${MODE_ATTR}="pick"], html[${MODE_ATTR}="pick"] * { cursor: default !important; }
html[${MODE_ATTR}="note"], html[${MODE_ATTR}="note"] * { cursor: crosshair !important; }
html[${MODE_ATTR}="locked"], html[${MODE_ATTR}="locked"] * { cursor: not-allowed !important; }
`;

/**
 * Styles for the editor's own interface. One sheet is shared by the editor's
 * element and by every pin, each of which has a shadow root of its own.
 *
 * The look is a quiet one: white cards on a near-white ground, hairline borders,
 * black for what is switched on, and one blue for what is selected on the page.
 */
export const css = `
:host {
  all: initial;
  --bg: #ffffff;
  --bg-soft: #fafafa;
  --bg-raised: #f4f4f5;
  --bg-hover: #ececee;
  --line: #e4e4e7;
  --line-strong: #d4d4d8;
  --text: #18181b;
  --soft: #3f3f46;
  --muted: #71717a;
  --faint: #a1a1aa;
  --ink: #18181b;
  --ink-text: #ffffff;
  --accent: #3563e9;
  --pending: #d97706;
  --sent: #3563e9;
  --done: #16a34a;
  --bad: #dc2626;
  --shadow: 0 0 0 1px rgba(24,24,27,.07), 0 12px 32px rgba(24,24,27,.13), 0 2px 6px rgba(24,24,27,.06);
  --shadow-small: 0 0 0 1px rgba(24,24,27,.08), 0 3px 10px rgba(24,24,27,.08);
  font: 13px/1.45 Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: var(--text);
  -webkit-font-smoothing: antialiased;
}
:host(${HOST_TAG}) { position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; }
:host(${PIN_TAG}) { position: fixed; left: 0; top: 0; pointer-events: none; }
* { box-sizing: border-box; }
button { font: inherit; color: inherit; background: none; border: 0; padding: 0; margin: 0; cursor: pointer; }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
svg { width: 16px; height: 16px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.grow { flex: 1; }

.outline { pointer-events: none; border-radius: 6px; }
.outline.hover { outline: 1px dashed color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: -1px; }
.outline.hover.locked { outline-color: #8e8e98; }
.outline.active { outline: 1px dashed var(--accent); outline-offset: -1px; }

.tag {
  pointer-events: none; white-space: nowrap; height: 20px; padding: 0 6px; border-radius: 5px; background: var(--accent); color: #fff;
  font-size: 11px; font-weight: 500; letter-spacing: .01em;
  display: flex; align-items: center; gap: 4px; max-width: 70vw; overflow: hidden; text-overflow: ellipsis;
}
.tag.locked { background: #6b6f7b; }
.tag svg { width: 12px; height: 12px; }

.marker {
  pointer-events: auto; height: 22px; min-width: 22px; padding: 0 5px; border-radius: 11px;
  display: flex; align-items: center; justify-content: center; gap: 3px;
  background: var(--bg); color: var(--tone);
  box-shadow: 0 0 0 1.5px var(--tone), 0 2px 8px rgba(24,24,27,.2);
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

.surface { pointer-events: auto; background: var(--bg); border-radius: 12px; box-shadow: var(--shadow); }

.tool {
  height: 28px; min-width: 28px; padding: 0 6px; border-radius: 7px; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  color: var(--text); font-size: 12.5px; font-weight: 500; white-space: nowrap;
}
.tool:hover { background: var(--bg-hover); }
.tool:active { transform: scale(.96); }
.tool[disabled] { opacity: .35; pointer-events: none; }
.tool.primary { background: var(--ink); color: var(--ink-text); padding: 0 10px; }
.tool.primary:hover { background: #2e2e33; }
kbd { font: 11px ui-sans-serif, system-ui, sans-serif; color: inherit; opacity: .6; }

/* The tools, down a side edge. They start on the right, over the agent's card, since the left edge is where an app keeps its own navigation, and go where the person drags them. */
.rail { position: fixed; right: 12px; top: calc(50% - 120px); transition: top .16s ease-out; display: flex; flex-direction: column; gap: 2px; padding: 4px; border-radius: 12px; box-shadow: var(--shadow-small); z-index: 100; touch-action: none; user-select: none; -webkit-user-select: none; }
.rail.left { right: auto; left: 12px; }
.rail.dragging { transition: none; cursor: grabbing; box-shadow: var(--shadow); }
.rail.dragging .tool { cursor: grabbing; }
.rail.dragging .tool::after { display: none; }
.rail .grip { height: 12px; display: flex; align-items: center; justify-content: center; border-radius: 6px; cursor: grab; }
.rail .grip::before { content: ""; width: 15px; height: 10px; background: radial-gradient(circle, var(--faint) 1px, transparent 1.3px) 0 0 / 5px 5px; }
.rail .grip:hover::before, .rail.dragging .grip::before { background-image: radial-gradient(circle, var(--soft) 1px, transparent 1.3px); }
.rail.dragging .grip { cursor: grabbing; }
.rail .tool { position: relative; width: 32px; height: 32px; padding: 0; border-radius: 8px; color: var(--soft); }
.rail .tool svg { width: 18px; height: 18px; }
.rail .tool.on, .rail .tool.on:hover { background: var(--ink); color: var(--ink-text); }
.rail .tool::after {
  content: attr(data-tip) "  " attr(data-keys); white-space: pre; position: absolute; right: calc(100% + 10px); top: 50%; transform: translateY(-50%);
  height: 24px; padding: 0 8px; border-radius: 6px; background: var(--ink); color: var(--ink-text); font-size: 12px; font-weight: 500; line-height: 24px;
  opacity: 0; pointer-events: none; transition: opacity .1s;
}
.rail .tool:hover::after { opacity: 1; transition-delay: .4s; }
.rail.left .tool::after { right: auto; left: calc(100% + 10px); }

/* A card that belongs to a part of the page: a field to say what should change, then what can be done. */
.sheet { width: 304px; padding: 4px; background: var(--bg-soft); border-radius: 14px; animation: rise .12s ease-out; }
.field {
  display: block; width: 100%; min-height: 40px; padding: 10px 12px; border: 1px solid var(--line-strong); border-radius: 10px; background: var(--bg);
  font: inherit; font-size: 13.5px; line-height: 1.4; color: var(--text); text-align: left; outline: none; resize: none;
}
button.field { color: var(--faint); cursor: text; }
button.field:hover { border-color: var(--faint); }
.field:focus { border-color: var(--faint); box-shadow: 0 0 0 3px rgba(24,24,27,.06); }
.field::placeholder, textarea::placeholder { color: var(--faint); }
.sheet > .field, .sheet > .card { margin-bottom: 4px; }
.sheet > :last-child { margin-bottom: 0; }
.do { width: 100%; min-height: 34px; padding: 0 6px 0 10px; border-radius: 8px; display: flex; align-items: center; gap: 10px; font-size: 13px; font-weight: 500; color: var(--text); text-align: left; }
.do:hover { background: var(--bg-hover); }
.do svg { color: #52525b; }
.do .label { flex: 1; min-width: 0; }
.do .hint { color: var(--muted); font-weight: 400; font-size: 12px; padding-right: 4px; }
.do .go { flex: 1; min-width: 0; height: 34px; display: flex; align-items: center; gap: 10px; font-weight: 500; text-align: left; }
.do[disabled], .do.off { opacity: .4; pointer-events: none; }
.rule { height: 1px; background: var(--line); margin: 4px 10px; }
.info { padding: 6px 10px; font-size: 12px; color: var(--muted); display: flex; align-items: center; gap: 8px; }
.info strong { color: var(--pending); font-weight: 500; }
.stepper { display: inline-flex; align-items: center; background: var(--bg-hover); border-radius: 6px; height: 24px; padding: 0 2px; flex: none; }
.do:hover .stepper { background: #e2e2e5; }
.stepper button { width: 20px; height: 24px; color: var(--muted); font-size: 14px; line-height: 1; }
.stepper button:hover { color: var(--text); }
.stepper span { min-width: 18px; text-align: center; font-variant-numeric: tabular-nums; font-size: 12.5px; font-weight: 500; }

/* A field with what goes with it underneath, in one box. */
.card { background: var(--bg); border: 1px solid var(--line-strong); border-radius: 10px; }
.card:focus-within { border-color: var(--faint); box-shadow: 0 0 0 3px rgba(24,24,27,.06); }
.card textarea {
  display: block; width: 100%; min-height: 60px; padding: 10px 12px 4px; border: 0; background: none; outline: none; resize: none;
  font: inherit; font-size: 13.5px; line-height: 1.45; color: var(--text);
}
.card .under { display: flex; align-items: center; gap: 4px; padding: 4px 6px 6px; }
.card .quote { margin: 10px 12px 0; }
.sheet.note { width: 324px; }

.wordings .row1 { display: flex; align-items: center; gap: 2px; min-height: 34px; padding: 0 3px; }
.wordings .where { min-width: 64px; text-align: center; font-size: 12.5px; font-weight: 500; font-variant-numeric: tabular-nums; white-space: nowrap; padding: 0 4px; }
.wordings .state { display: flex; align-items: center; gap: 8px; color: var(--muted); font-size: 12.5px; padding: 0 7px; white-space: normal; min-height: 34px; }
.wordings .state.error { color: var(--bad); }

/* Everything changed or noted on one element. */
.popover { width: 324px; padding: 12px; border-radius: 14px; animation: rise .12s ease-out; }
.popover .warn, .item .warn { color: var(--pending); }
.popover .error, .item .error { color: var(--bad); }
.quote { margin: 0 0 8px; padding: 2px 0 2px 8px; border-left: 2px solid var(--line); color: var(--muted); font-size: 12px; font-style: italic; }
.items { display: flex; flex-direction: column; max-height: min(420px, 60vh); overflow: auto; margin: -4px; padding: 4px; }
.item + .item { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line); }
.item .head { display: flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 500; margin-bottom: 7px; color: var(--tone); }
.item .head svg { width: 14px; height: 14px; }
.item .head .state { color: var(--muted); font-weight: 400; }
.item .meta { color: var(--muted); font-size: 12px; margin: 7px 0 0; display: flex; flex-direction: column; gap: 3px; }
/* A long text scrolls in its box. A shade at the edge says there is more that way: what covers it moves with the text,
   and leaves it once the text goes on past that edge. */
.compare {
  border-radius: 8px; padding: 7px 10px; font-size: 13px; line-height: 1.5; max-height: 160px; overflow: auto; word-break: break-word;
  background:
    linear-gradient(var(--bg-raised) 40%, transparent) top / 100% 28px no-repeat local,
    linear-gradient(transparent, var(--bg-raised) 60%) bottom / 100% 28px no-repeat local,
    linear-gradient(rgba(24,24,27,.14), transparent) top / 100% 12px no-repeat scroll,
    linear-gradient(transparent, rgba(24,24,27,.14)) bottom / 100% 12px no-repeat scroll,
    var(--bg-raised);
}
.compare + .compare { margin-top: 5px; }
.compare .cap { display: block; font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); margin-bottom: 2px; }
.compare del { color: #b42318; background: rgba(220,38,38,.12); text-decoration: line-through; border-radius: 2px; }
.compare ins { color: #0f7a37; background: rgba(22,163,74,.14); text-decoration: none; border-radius: 2px; }
.compare .gap { color: var(--faint); }
.reply { margin-top: 7px; padding: 7px 10px; border-radius: 8px; background: color-mix(in srgb, var(--accent) 7%, var(--bg)); font-size: 12px; line-height: 1.45; }
.reply .cap { display: block; font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); margin-bottom: 2px; }
/* A note is a conversation: what was said before stands back, and the person goes on in the box under it. */
.item .was { opacity: .6; }
.item .reply + .compare { margin-top: 7px; }
.item .turn { margin: 7px 2px 0; color: var(--muted); font-size: 12px; }
.item .turn + .compare, .item .compare + .turn { margin-top: 7px; }
.answer { display: flex; align-items: flex-end; gap: 4px; margin-top: 9px; padding: 3px; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; }
.answer:focus-within { border-color: var(--line-strong); }
.answer textarea {
  display: block; flex: 1; min-width: 0; height: 30px; min-height: 30px; max-height: 110px; padding: 6px 7px; border: 0; background: none; outline: none; resize: none;
  font: inherit; font-size: 13px; line-height: 1.4; color: var(--text);
}
.answer .plane { width: 28px; height: 28px; border-radius: 8px; }
.actions { display: flex; gap: 6px; margin-top: 10px; justify-content: flex-end; align-items: center; }
/* "Hold to see before" has a line of its own under what changed, the same in the card of a note and of a text: it changes nothing. */
.item .peek { display: flex; margin-top: 8px; }
.item .btn.held, .item .btn.held:hover { background: var(--ink); color: var(--ink-text); transform: none; }
/* While it is held, the card stays where it is and makes way for the page under it: only the button that is held is left. */
.popover.peeking { background: transparent; box-shadow: none; }
.popover.peeking * { visibility: hidden; }
.popover.peeking .held, .popover.peeking .held * { visibility: visible; }
.popover.peeking .held { box-shadow: var(--shadow-small); }
.foot { display: flex; margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--line); }
.btn { height: 28px; padding: 0 10px; border-radius: 7px; background: var(--bg-raised); font-size: 12.5px; font-weight: 500; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.btn:hover { background: var(--bg-hover); }
.btn:active { transform: scale(.97); }
.btn.primary { background: var(--ink); color: var(--ink-text); }
.btn.primary:hover { background: #2e2e33; }
.btn.quiet { background: none; color: var(--muted); padding: 0 7px; }
.btn.quiet:hover { color: var(--text); background: var(--bg-hover); }
.btn.danger:hover { color: var(--bad); }
.btn[disabled] { opacity: .4; pointer-events: none; }
.btn svg { width: 14px; height: 14px; }

/* The agent, bottom right: what it is doing, what waits to be sent, and a place to write to it. Dragged by its head, it goes to the left corner or the middle of the bottom edge. */
.dock { position: fixed; right: 12px; bottom: 12px; width: 372px; max-width: calc(100vw - 76px); padding: 4px; border-radius: 16px; background: var(--bg-soft); display: none; flex-direction: column; gap: 4px; z-index: 100; }
.dock[data-at="left"] { right: auto; left: 12px; }
.dock[data-at="middle"] { left: 0; right: 0; margin: 0 auto; }
.dock[data-moves] > .head { cursor: grab; touch-action: none; user-select: none; -webkit-user-select: none; }
.dock.dragging, .dock.dragging * { cursor: grabbing !important; }
.dock.on { display: flex; }
.rail.off { display: none; }
.launcher { position: fixed; right: 14px; bottom: 14px; width: 34px; height: 34px; border-radius: 50%; display: none; align-items: center; justify-content: center; pointer-events: auto; background: var(--ink); color: var(--ink-text); box-shadow: 0 0 0 1px rgba(255,255,255,.14), 0 4px 14px rgba(24,24,27,.28); z-index: 100; opacity: .9; transition: transform .12s ease-out, opacity .12s ease-out; }
.launcher.on { display: flex; }
.launcher:hover { opacity: 1; transform: scale(1.07); }
.launcher:active { transform: scale(.96); }
.launcher svg { width: 15px; height: 15px; }
.launcher .badge { position: absolute; top: -4px; right: -4px; min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box; border-radius: 8px; background: var(--pending); color: #fff; font-size: 10px; font-weight: 600; line-height: 16px; text-align: center; font-variant-numeric: tabular-nums; box-shadow: 0 0 0 2px var(--bg); }
.launcher.bad .badge { background: var(--bad); }
.launcher .ring { position: absolute; inset: -4px; border-radius: 50%; border: 2px solid color-mix(in srgb, var(--sent) 22%, transparent); border-top-color: var(--sent); animation: spin .8s linear infinite; }
.dock > .head { display: flex; align-items: center; gap: 2px; min-height: 30px; padding: 0 0 0 2px; }
.agent, .changes { display: inline-flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px; border-radius: 8px; color: var(--muted); font-size: 12.5px; font-weight: 500; white-space: nowrap; min-width: 0; }
/* Where the changes stand is what the line is for: the agent's words give way first. */
.agent { flex: none; min-width: 28px; gap: 7px; }
.changes { flex: none; }
.dock > .head.tight .agent { flex: 0 100 auto; }
.dock > .head.tight .changes { flex: 0 1 auto; overflow: hidden; }
.changes .count { overflow: hidden; text-overflow: ellipsis; }
.changes .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); flex: none; }
.changes svg { width: 13px; height: 13px; flex: none; }
.changes[data-tone="pending"] { color: var(--text); }
.changes[data-tone="pending"] .dot { background: var(--pending); }
.changes[data-tone="working"] { color: var(--text); }
.changes[data-tone="working"] .spinner { color: var(--sent); }
.changes[data-tone="working"] .dot { background: var(--sent); }
.changes[data-tone="landed"] svg { color: var(--done); }
.changes[data-tone="failed"] { color: var(--bad); }
.dock > .head .btn.clear { height: 24px; padding: 0 7px; font-size: 12px; color: var(--muted); }
.agent .text { overflow: hidden; text-overflow: ellipsis; }
.agent:hover, .changes:hover { background: var(--bg-hover); color: var(--text); }
.agent.on, .agent.busy, .changes.on { color: var(--text); }
.agent.on, .changes.on { background: var(--bg-hover); }
.agent .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); flex: none; }
.agent.ready .dot { background: var(--done); box-shadow: 0 0 0 3px color-mix(in srgb, var(--done) 20%, transparent); }
.agent.idle .dot { background: var(--pending); }
.changes { font-variant-numeric: tabular-nums; }
.dock > .head .tool { color: var(--muted); }
.thread { display: none; flex-direction: column; min-height: 96px; max-height: min(420px, 58vh); background: var(--bg); border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
.dock.open .thread { display: flex; animation: rise .12s ease-out; }
.pane { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.pane .top { display: flex; align-items: center; gap: 6px; padding: 8px 8px 8px 12px; font-size: 12.5px; color: var(--muted); border-bottom: 1px solid var(--line); min-height: 44px; }
.pane .top b { color: var(--text); font-weight: 500; }
.list { overflow: auto; padding: 4px; flex: 1; min-height: 0; }
.group { display: flex; align-items: center; gap: 6px; padding: 8px 8px 3px; font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
.group button { text-transform: none; letter-spacing: 0; font-size: 11.5px; font-weight: 500; color: var(--accent); }
.group button:hover { text-decoration: underline; }
.row { width: 100%; display: flex; align-items: flex-start; gap: 9px; padding: 7px 8px; border-radius: 8px; text-align: left; }
.row:hover { background: var(--bg-hover); }
.row > svg { width: 14px; height: 14px; margin-top: 2px; color: var(--tone); }
.row .what { flex: 1; min-width: 0; }
.row .what div { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row .what small { color: var(--muted); font-size: 11.5px; }
.row s { color: var(--muted); }
.empty { padding: 26px 18px; color: var(--muted); text-align: center; font-size: 12.5px; line-height: 1.55; }
.help { padding: 10px 12px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; line-height: 1.5; }
.help code, .empty code { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--text); background: var(--bg-raised); padding: 1px 5px; border-radius: 4px; }

.feed { flex: 1; min-height: 0; overflow: auto; padding: 12px; display: flex; flex-direction: column; gap: 6px; }
.line { font-size: 12px; line-height: 1.45; color: var(--muted); display: flex; gap: 8px; align-items: flex-start; }
.line svg { width: 13px; height: 13px; margin-top: 2px; }
.line.person { align-self: flex-end; max-width: 86%; background: var(--bg-raised); color: var(--text); padding: 8px 12px; border-radius: 14px; font-size: 13px; line-height: 1.5; margin: 6px 0 4px; }
.line.say { color: var(--text); font-size: 13px; line-height: 1.55; padding: 2px 0 4px; }
.line.done { color: var(--done); }
.line.failed { color: var(--bad); }
.line.now { color: var(--text); }

.send { width: 100%; height: 36px; padding: 0 12px; border-radius: 10px; background: var(--ink); color: var(--ink-text); display: flex; align-items: center; gap: 10px; font-size: 13px; font-weight: 500; text-align: left; }
.send:hover { background: #2e2e33; }
.send:active { transform: scale(.99); }
.send .label { flex: 1; }
.composer { background: var(--bg); border: 1px solid var(--line); border-radius: 12px; }
.composer:focus-within { border-color: var(--line-strong); }
.composer textarea {
  display: block; width: 100%; height: 38px; min-height: 38px; max-height: 120px; padding: 10px 12px 2px; border: 0; background: none; outline: none; resize: none;
  font: inherit; font-size: 13.5px; line-height: 1.45; color: var(--text);
}
.composer .under { display: flex; align-items: center; gap: 2px; padding: 2px 6px 6px 4px; }
.controls { display: flex; align-items: center; gap: 2px; flex: 1; min-width: 0; }
/* One button for the model and how hard it thinks, and the menu it opens over the card. */
.picker { position: relative; display: inline-flex; min-width: 0; }
.choice { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 6px 0 8px; border-radius: 7px; font-size: 12.5px; font-weight: 500; color: var(--text); white-space: nowrap; min-width: 0; }
.choice:hover, .choice.on { background: var(--bg-hover); }
.choice .effort { color: var(--muted); }
.choice svg { width: 12px; height: 12px; color: var(--muted); }
.menu { position: absolute; left: -5px; bottom: calc(100% + 10px); display: flex; gap: 4px; padding: 4px; z-index: 5; }
.menu.fresh { animation: rise .12s ease-out; }
.menu .column { display: flex; flex-direction: column; gap: 1px; min-width: 128px; }
.menu .column + .column { border-left: 1px solid var(--line); padding-left: 4px; }
.menu .title { padding: 5px 8px 4px; font-size: 11px; font-weight: 500; color: var(--muted); }
.menu button { display: flex; align-items: center; justify-content: space-between; gap: 14px; height: 28px; padding: 0 8px; border-radius: 7px; font-size: 12.5px; font-weight: 500; color: var(--soft); text-align: left; white-space: nowrap; }
.menu button:hover, .menu button:focus-visible { background: var(--bg-hover); color: var(--text); outline: none; }
.menu button.on { color: var(--text); }
.menu button svg { width: 13px; height: 13px; }
.switch { display: inline-flex; align-items: center; gap: 7px; height: 28px; padding: 0 8px; border-radius: 7px; font-size: 12.5px; font-weight: 500; color: var(--soft); cursor: pointer; user-select: none; }
.switch:hover { background: var(--bg-hover); }
.switch i { width: 24px; height: 14px; border-radius: 7px; background: #c8c8cf; position: relative; transition: background .12s; flex: none; }
.switch i::after { content: ""; position: absolute; left: 2px; top: 2px; width: 10px; height: 10px; border-radius: 50%; background: #fff; transition: transform .12s; }
.switch.on i { background: var(--ink); }
.switch.on i::after { transform: translateX(10px); }
.plane { width: 30px; height: 30px; border-radius: 9px; background: var(--bg-raised); color: var(--faint); display: inline-flex; align-items: center; justify-content: center; flex: none; }
.plane.ready { background: var(--ink); color: var(--ink-text); }
.plane.ready:hover { background: #2e2e33; }

.toast { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); padding: 8px 12px; border-radius: 10px; font-size: 12.5px; max-width: 440px; display: none; z-index: 101; background: var(--ink); color: var(--ink-text); }
.toast.on { display: block; animation: rise .14s ease-out; }
/* An explanation of one of the editor's buttons. It takes no click and no focus. */
.tip { position: fixed; z-index: 300; width: max-content; max-width: 288px; padding: 9px 11px; border-radius: 10px; background: var(--ink); color: var(--ink-text); font-size: 12px; line-height: 1.45; pointer-events: none; box-shadow: var(--shadow); }
.tip[hidden] { display: none; }
.tip strong { display: block; font-weight: 600; margin-bottom: 5px; }
.tip .mode { display: flex; gap: 8px; padding: 1px 0; color: rgba(255,255,255,.55); }
.tip .mode b { flex: none; width: 22px; font-weight: 600; }
.tip .mode.now { color: var(--ink-text); }
.tip p { margin: 6px 0 0; padding-top: 6px; border-top: 1px solid rgba(255,255,255,.14); color: rgba(255,255,255,.75); }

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
  pointer: '<path d="M3.6 2.9l9.2 3.9-3.9 1.5-1.5 3.9z"/>',
  type: '<path d="M3.6 4.6V3.2h8.8v1.4M8 3.2v9.6M6.2 12.8h3.6"/>',
  pencil: '<path d="M11.2 2.6l2.2 2.2L6 12.2l-2.8.6.6-2.8z"/>',
  layers: '<path d="M8 2.6l5.4 2.7L8 8 2.6 5.3zM2.6 8L8 10.7 13.4 8M2.6 10.7L8 13.4l5.4-2.7"/>',
  note: '<path d="M8 2.9c3 0 5.3 1.9 5.3 4.4S11 11.7 8 11.7c-.5 0-1-.05-1.5-.16L3.4 13l.75-2.5C3.2 9.7 2.7 8.6 2.7 7.3 2.7 4.8 5 2.9 8 2.9z"/>',
  check: '<path d="M3.4 8.6l3 3 6.2-6.8"/>',
  x: '<path d="M4 4l8 8M12 4l-8 8"/>',
  send: '<path d="M13.4 2.6L2.6 6.6l4.4 2 2 4.4z"/>',
  lock: '<path d="M5.2 7.4V5.6a2.8 2.8 0 015.6 0v1.8M4 7.4h8v5.4H4z"/>',
  undo: '<path d="M5.4 3.6L2.6 6.4l2.8 2.8M3 6.4h6.2a3.4 3.4 0 010 6.8H7"/>',
  alert: '<path d="M8 4.4v4.4M8 11.4v.2"/>',
  down: '<path d="M4 6l4 4 4-4"/>',
  left: '<path d="M10 4L6 8l4 4"/>',
  right: '<path d="M6 4l4 4-4 4"/>',
  code: '<path d="M5.6 4.8L2.6 8l3 3.2M10.4 4.8l3 3.2-3 3.2"/>',
  stop: '<path d="M4.6 4.6h6.8v6.8H4.6z"/>',
  file: '<path d="M4.2 2.6h5l2.6 2.6v8.2H4.2zM9 2.8v2.6h2.6"/>',
  search: '<path d="M7.2 11.4a4.2 4.2 0 100-8.4 4.2 4.2 0 000 8.4zM10.4 10.4l3 3"/>',
  hide: '<path d="M2.2 8s2.1-3.8 5.8-3.8S13.8 8 13.8 8s-2.1 3.8-5.8 3.8S2.2 8 2.2 8z"/><path d="M3.2 12.8l9.6-9.6"/>',
  eye: '<path d="M2.2 8s2.1-3.8 5.8-3.8S13.8 8 13.8 8s-2.1 3.8-5.8 3.8S2.2 8 2.2 8z"/><circle cx="8" cy="8" r="1.8"/>',
  clock: '<circle cx="8" cy="8" r="5.4"/><path d="M8 5.2V8l1.9 1.4"/>',
};

export function icon(name: string): string {
  return `<svg viewBox="0 0 16 16" aria-hidden="true">${paths[name] ?? ''}</svg>`;
}
