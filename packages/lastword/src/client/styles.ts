import { CLONE_ATTR, DARK_ATTR, HIDDEN_ATTR, HOST_TAG, LOCKED_ATTR, MODE_ATTR, PEEK_ATTR, PIN_TAG, STAYS_ATTR, VEILED_ATTR } from './dom.js';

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
 * Two materials. The editor's own controls (the round button, the tools, the agent's card, the card of an
 * element, menus, tips and toasts) are glass: a translucent fill that blurs the page behind it, a lit rim and
 * a soft shadow. Inside a card everything is a plain fill, never glass on glass. What it draws on the page
 * itself (outlines, name tags, markers) is ink, solid and thin, since it has to read on whatever is under it.
 * One accent, ink, for what is switched on and for the one button that does what the view is for; red and
 * green only for what failed and what landed, and green for the light that says an agent is there.
 *
 * Everything takes one tone, light or dark, read from the page (`tone.ts`). Each tone is one block of
 * custom properties on the editor's element; pins are its children and take them from it.
 */
export const css = `
:host {
  all: initial;
  --ease: cubic-bezier(.23, 1, .32, 1);
  /* The edge of a field that the pointer is over or that has the keyboard. */
  --edge-on: color-mix(in srgb, var(--ink) 30%, transparent);
  font: 13px/1.45 Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: var(--text);
  -webkit-font-smoothing: antialiased;
}
/* The light tone. The glass is thick enough for every text on it to keep 4.5:1 over a black page behind it. */
:host(${HOST_TAG}) {
  --glass: rgba(250, 250, 251, .84);
  --glass-thin: rgba(250, 250, 251, .72);
  --blur: blur(24px) saturate(1.6);
  --blur-thin: blur(14px) saturate(1.5);
  --rim: inset 0 1px 0 rgba(255, 255, 255, .8), inset 0 0 0 1px rgba(255, 255, 255, .4);
  --shadow: 0 0 0 1px rgba(24, 24, 27, .08), 0 14px 36px rgba(24, 24, 27, .14), 0 2px 8px rgba(24, 24, 27, .06);
  --shadow-small: 0 0 0 1px rgba(24, 24, 27, .08), 0 4px 14px rgba(24, 24, 27, .1);
  --paper: rgba(255, 255, 255, .78);
  --well: #f1f1f3;
  --fill: rgba(24, 24, 27, .055);
  --fill-hover: rgba(24, 24, 27, .09);
  --fill-strong: rgba(24, 24, 27, .15);
  --line: rgba(24, 24, 27, .09);
  --line-strong: rgba(24, 24, 27, .16);
  --text: #18181b;
  --soft: #3f3f46;
  --muted: #52525b;
  --hint: #66666f;
  --faint: #a1a1aa;
  --ink: #18181b;
  --ink-text: #ffffff;
  --ink-hover: #36363c;
  --halo: rgba(255, 255, 255, .85);
  --done: #166534;
  --bad: #b91c1c;
  /* The status light of an agent that is there: the one colour that is not about a change. */
  --live: #16a34a;
}
/* The dark tone, for a dark page: the same parts, the other way round. The blurs are the same in both. */
:host(${HOST_TAG}[${DARK_ATTR}]) {
  --glass: rgba(30, 30, 34, .86);
  --glass-thin: rgba(30, 30, 34, .72);
  --rim: inset 0 1px 0 rgba(255, 255, 255, .12), inset 0 0 0 1px rgba(255, 255, 255, .07);
  --shadow: 0 0 0 1px rgba(0, 0, 0, .55), 0 14px 36px rgba(0, 0, 0, .5), 0 2px 8px rgba(0, 0, 0, .3);
  --shadow-small: 0 0 0 1px rgba(0, 0, 0, .5), 0 4px 14px rgba(0, 0, 0, .35);
  --paper: rgba(0, 0, 0, .2);
  --well: #2a2a2f;
  --fill: rgba(255, 255, 255, .06);
  --fill-hover: rgba(255, 255, 255, .1);
  --fill-strong: rgba(255, 255, 255, .18);
  --line: rgba(255, 255, 255, .09);
  --line-strong: rgba(255, 255, 255, .16);
  --text: #f4f4f5;
  --soft: #d4d4d8;
  --muted: #bdbdc6;
  --hint: #a6a6b0;
  --faint: #71717a;
  --ink: #f4f4f5;
  --ink-text: #18181b;
  --ink-hover: #dcdce0;
  --halo: rgba(0, 0, 0, .7);
  --done: #4ade80;
  --bad: #fca5a5;
  --live: #4ade80;
}
:host(${HOST_TAG}) { position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; }
:host(${PIN_TAG}) { position: fixed; left: 0; top: 0; pointer-events: none; }
* { box-sizing: border-box; }
button { font: inherit; color: inherit; background: none; border: 0; padding: 0; margin: 0; cursor: pointer; }
button:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
svg { width: 16px; height: 16px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.grow { flex: 1; }

/* Ink on the page. A thin dashed line over a pale one of the same shape, so that it reads on a light page, a dark one and a busy one.
   Picked, it is the same line at full strength: it neither moves nor grows. */
.outline { pointer-events: none; border-radius: 6px; }
.outline.hover { outline: 1px dashed color-mix(in srgb, var(--ink) 55%, transparent); outline-offset: -1px; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--halo) 55%, transparent); }
.outline.hover.locked { outline-color: color-mix(in srgb, var(--ink) 35%, transparent); }
.outline.active { outline: 1px dashed var(--ink); outline-offset: -1px; box-shadow: inset 0 0 0 1px var(--halo); }

.tag {
  pointer-events: none; white-space: nowrap; height: 20px; padding: 0 7px; border-radius: 6px; background: var(--ink); color: var(--ink-text);
  box-shadow: 0 0 0 1px var(--halo);
  font-size: 11px; font-weight: 500; letter-spacing: .01em;
  display: flex; align-items: center; gap: 4px; max-width: 70vw; overflow: hidden; text-overflow: ellipsis;
}
.tag.locked { background: color-mix(in srgb, var(--ink) 62%, var(--ink-text)); }
.tag svg { width: 12px; height: 12px; }

/* A marker keeps its size and place under the pointer: only its fill changes. Its place to press reaches a little past it. */
.marker {
  pointer-events: auto; position: relative; height: 22px; min-width: 22px; padding: 0 5px; border-radius: 11px;
  display: flex; align-items: center; justify-content: center; gap: 3px;
  background: var(--ink-text); color: var(--tone);
  box-shadow: 0 0 0 1.5px var(--tone), 0 2px 8px rgba(0, 0, 0, .22);
  transition: background-color .12s, color .12s;
}
.marker::after { content: ""; position: absolute; inset: -3px; border-radius: 14px; }
.marker:hover { background: color-mix(in srgb, var(--tone) 14%, var(--ink-text)); }
.marker.open { background: var(--tone); color: var(--ink-text); }
/* An edited text that has landed: a dot where its marker was, in the same room, so that it can still be told which were edited. */
.marker.quiet, .marker.quiet.open { width: 22px; padding: 0; background: none; box-shadow: none; }
.marker.quiet::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--tone); box-shadow: 0 0 0 2px var(--ink-text); }
.marker.quiet:hover, .marker.quiet.open { background: color-mix(in srgb, var(--tone) 24%, transparent); }
.marker[data-covered] { visibility: hidden; }
.marker svg { width: 13px; height: 13px; stroke-width: 1.7; }
.marker[data-tone="sent"] { animation: pulse 1.4s ease-in-out infinite; }
/* A version of the note is in the code: the ink dot its tab carries on the card, on whatever fill the marker has. */
.marker .in-code { width: 5px; height: 5px; flex: none; border-radius: 50%; background: var(--ink); }
.marker.open .in-code { background: var(--ink-text); }
.spinner { width: 11px; height: 11px; flex: none; border-radius: 50%; border: 2px solid color-mix(in srgb, currentColor 25%, transparent); border-top-color: currentColor; animation: spin .7s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: .55; } }

/* Glass, for the editor's own controls: the page stays in sight through it, blurred so that their words read. */
.surface {
  pointer-events: auto; border-radius: 12px;
  background: var(--glass); -webkit-backdrop-filter: var(--blur); backdrop-filter: var(--blur);
  box-shadow: var(--rim), var(--shadow);
}
/* The agent's card and the tools hold glass of their own, the menu and the names of the tools, which must see the page
   through them. A blur on an element hides the page from the blurs inside it, so theirs is drawn behind them, not by them. */
.dock, .rail { pointer-events: auto; box-shadow: var(--shadow); }
.dock::before, .rail::before {
  content: ""; position: absolute; inset: 0; z-index: -1; border-radius: inherit; pointer-events: none;
  background: var(--glass); -webkit-backdrop-filter: var(--blur); backdrop-filter: var(--blur); box-shadow: var(--rim);
}
.rail { box-shadow: var(--shadow-small); }
.rail::before { background: var(--glass-thin); -webkit-backdrop-filter: var(--blur-thin); backdrop-filter: var(--blur-thin); }

.tool {
  height: 28px; min-width: 28px; padding: 0 6px; border-radius: 14px; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  color: var(--text); font-size: 12.5px; font-weight: 500; white-space: nowrap; transition: background-color .12s, color .12s;
}
.tool:hover { background: var(--fill-hover); }
.tool:active { background: var(--fill-strong); }
.tool[disabled] { opacity: .35; pointer-events: none; }
.tool.primary { background: var(--ink); color: var(--ink-text); padding: 0 11px; }
.tool.primary:hover { background: var(--ink-hover); }
/* A key stands back from the word it goes with by its colour, which keeps 4.5:1; on a filled button it is the button's own colour, a little lighter. */
kbd { font: 11px ui-sans-serif, system-ui, sans-serif; color: var(--muted); }
.key { display: inline-block; min-width: 16px; padding: 0 3px; border: 1px solid var(--line-strong); border-radius: 4px; font-size: 10px; line-height: 14px; text-align: center; }
.primary kbd, .send kbd { color: inherit; opacity: .72; }
.dock.writing .send kbd { color: var(--soft); opacity: 1; }

/* The tools, down a side edge. They start on the right, over the agent's card, since the left edge is where an app keeps its own navigation, and go where the person drags them.
   A capsule of thin glass; the tool that is on is a soft fill. Nothing in it moves or grows under the pointer. */
.rail { position: fixed; right: 12px; top: calc(50% - 120px); transition: top .16s ease-out; display: flex; flex-direction: column; gap: 2px; padding: 4px; border-radius: 20px; z-index: 100; touch-action: none; user-select: none; -webkit-user-select: none; }
.rail.left { right: auto; left: 12px; }
.rail.dragging { transition: none; cursor: grabbing; box-shadow: var(--shadow); }
.rail.dragging .tool { cursor: grabbing; }
.rail.dragging .tool::after { display: none; }
.rail .grip { height: 12px; display: flex; align-items: center; justify-content: center; border-radius: 6px; cursor: grab; }
.rail .grip::before { content: ""; width: 15px; height: 10px; background: radial-gradient(circle, var(--faint) 1px, transparent 1.3px) 0 0 / 5px 5px; }
.rail .grip:hover::before, .rail.dragging .grip::before { background-image: radial-gradient(circle, var(--soft) 1px, transparent 1.3px); }
.rail.dragging .grip { cursor: grabbing; }
.rail .tool { position: relative; width: 32px; height: 32px; padding: 0; border-radius: 16px; color: var(--soft); }
.rail .tool svg { width: 18px; height: 18px; }
.rail .tool:hover { background: var(--fill); }
.rail .tool.on, .rail .tool.on:hover { background: var(--fill-strong); color: var(--text); box-shadow: inset 0 0 0 1px var(--line); }
.rail .tool::after {
  content: attr(data-tip) "  " attr(data-keys); white-space: pre; position: absolute; right: calc(100% + 12px); top: 50%; transform: translateY(-50%);
  height: 26px; padding: 0 10px; border-radius: 13px; color: var(--text); font-size: 12px; font-weight: 500; line-height: 26px;
  background: var(--glass); -webkit-backdrop-filter: var(--blur-thin); backdrop-filter: var(--blur-thin); box-shadow: var(--rim), var(--shadow-small);
  opacity: 0; pointer-events: none; transition: opacity .1s;
}
.rail .tool:hover::after { opacity: 1; transition-delay: .4s; }
.rail.left .tool::after { right: auto; left: calc(100% + 12px); }

/* A card that belongs to a part of the page: a field to say what should change, then what can be done. */
.sheet { width: 304px; padding: 4px; border-radius: 16px; animation: arrive .18s var(--ease) both; }
.field {
  display: block; width: 100%; min-height: 40px; padding: 10px 12px; border: 1px solid var(--line-strong); border-radius: 12px; background: var(--paper);
  font: inherit; font-size: 13.5px; line-height: 1.4; color: var(--text); text-align: left; outline: none; resize: none;
}
button.field { color: var(--hint); cursor: text; }
button.field:hover { border-color: var(--edge-on); }
.field:focus { border-color: var(--edge-on); box-shadow: 0 0 0 3px var(--fill); }
.field::placeholder, textarea::placeholder { color: var(--hint); }
.sheet > .field, .sheet > .card { margin-bottom: 4px; }
.sheet > :last-child { margin-bottom: 0; }
.do { width: 100%; min-height: 34px; padding: 0 6px 0 10px; border-radius: 12px; display: flex; align-items: center; gap: 10px; font-size: 13px; font-weight: 500; color: var(--text); text-align: left; }
.do:hover { background: var(--fill-hover); }
.do svg { color: var(--soft); }
.do .label { flex: 1; min-width: 0; }
.do .hint { color: var(--muted); font-weight: 400; font-size: 12px; padding-right: 4px; }
.do .go { flex: 1; min-width: 0; height: 34px; display: flex; align-items: center; gap: 10px; font-weight: 500; text-align: left; }
.do[disabled], .do.off { opacity: .4; pointer-events: none; }
.rule { height: 1px; background: var(--line); margin: 4px 10px; }
.info { padding: 6px 10px; font-size: 12px; color: var(--muted); display: flex; align-items: center; gap: 8px; }
.info strong { color: var(--text); font-weight: 500; }
.stepper { display: inline-flex; align-items: center; background: var(--fill-hover); border-radius: 12px; height: 24px; padding: 0 2px; flex: none; }
.do:hover .stepper { background: var(--fill-strong); }
.stepper button { width: 20px; height: 24px; color: var(--muted); font-size: 14px; line-height: 1; }
.stepper button:hover { color: var(--text); }
.stepper span { min-width: 18px; text-align: center; font-variant-numeric: tabular-nums; font-size: 12.5px; font-weight: 500; }

/* A field with what goes with it underneath, in one box. */
.card { background: var(--paper); border: 1px solid var(--line-strong); border-radius: 12px; }
.card:focus-within { border-color: var(--edge-on); box-shadow: 0 0 0 3px var(--fill); }
.card textarea {
  display: block; width: 100%; min-height: 60px; padding: 10px 12px 4px; border: 0; background: none; outline: none; resize: none;
  font: inherit; font-size: 13.5px; line-height: 1.45; color: var(--text);
}
.card .under { display: flex; align-items: center; gap: 4px; padding: 4px 6px 6px; }
.card .quote { margin: 10px 12px 0; }
.sheet.note { width: 324px; }

.wordings .versions { margin: 4px 4px 8px; }
.wordings .versions .says { display: flex; align-items: center; gap: 6px; height: 24px; color: var(--muted); }
.wordings .versions .says.error { height: 40px; color: var(--bad); }
.wordings .versions .actions { display: flex; align-items: center; margin-top: 6px; }

/* Everything changed or noted on one element. */
.popover { width: 324px; padding: 12px; border-radius: 16px; animation: arrive .18s var(--ease) both; }
.popover .warn, .item .warn { color: var(--text); font-weight: 500; }
.popover .error, .item .error { color: var(--bad); }
.quote { margin: 0 0 8px; padding: 2px 0 2px 8px; border-left: 2px solid var(--line-strong); color: var(--muted); font-size: 12px; font-style: italic; }
.items { display: flex; flex-direction: column; max-height: min(420px, 60vh); overflow: auto; margin: -4px; padding: 4px; }
.item + .item { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line); }
.item .head { display: flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 500; margin-bottom: 7px; color: var(--tone); }
.item .head svg { width: 14px; height: 14px; }
.item .head .state { color: var(--muted); font-weight: 400; }
.item .meta { color: var(--muted); font-size: 12px; margin: 7px 0 0; display: flex; flex-direction: column; gap: 3px; }
/* A long text scrolls in its box. A shade at the edge says there is more that way: what covers it moves with the text,
   and leaves it once the text goes on past that edge. The box is solid, so that what covers the shade hides it. */
.compare {
  border-radius: 8px; padding: 7px 10px; font-size: 13px; line-height: 1.5; max-height: 160px; overflow: auto; word-break: break-word;
  background:
    linear-gradient(var(--well) 40%, transparent) top / 100% 28px no-repeat local,
    linear-gradient(transparent, var(--well) 60%) bottom / 100% 28px no-repeat local,
    linear-gradient(rgba(0, 0, 0, .14), transparent) top / 100% 12px no-repeat scroll,
    linear-gradient(transparent, rgba(0, 0, 0, .14)) bottom / 100% 12px no-repeat scroll,
    var(--well);
}
.compare + .compare { margin-top: 5px; }
.compare .cap { display: block; font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); margin-bottom: 2px; }
.compare del { color: var(--bad); background: color-mix(in srgb, var(--bad) 13%, transparent); text-decoration: line-through; border-radius: 2px; }
.compare ins { color: var(--done); background: color-mix(in srgb, var(--done) 14%, transparent); text-decoration: none; border-radius: 2px; }
.compare .gap { color: var(--hint); }
.reply { margin-top: 7px; padding: 7px 10px; border-radius: 8px; background: var(--fill); font-size: 12px; line-height: 1.45; }
.reply .cap { display: block; font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); margin-bottom: 2px; }
/* A note is a conversation: what was said before stands back, and the person goes on in the box under it. */
.item .was { opacity: .6; }
.item .reply + .compare { margin-top: 7px; }
.item .turn { margin: 7px 2px 0; color: var(--muted); font-size: 12px; }
.item .turn + .compare, .item .compare + .turn { margin-top: 7px; }
.answer { display: flex; align-items: flex-end; margin-top: 9px; padding: 3px; background: var(--paper); border: 1px solid var(--line-strong); border-radius: 12px; }
.answer:focus-within { border-color: var(--edge-on); }
/* The words run up to the round controls beside them, which keep room around their marks: so the longest of the
   box's prompts takes one line with the control that records a clip in the row as well. */
.answer textarea {
  display: block; flex: 1; min-width: 0; height: 30px; min-height: 30px; max-height: 110px; padding: 6px 0 6px 7px; border: 0; background: none; outline: none; resize: none;
  font: inherit; font-size: 13px; line-height: 1.4; color: var(--text);
}
.answer .plane { width: 28px; height: 28px; border-radius: 14px; margin-left: 4px; }
.actions { display: flex; gap: 6px; margin-top: 10px; justify-content: flex-end; align-items: center; }

/* A clip: the pictures the agent gets, in order, each with its time. It lies inside a card, so it is plain fills, never glass. */
.clip { margin: 6px 0 0; }
.card .clip-slot, .composer .clip-slot { padding: 0 12px; }
.card .clip-slot:not(:empty) { padding-bottom: 6px; }
.composer .clip-slot:not(:empty) { padding-top: 10px; }
.clip .cap { color: var(--muted); font-size: 12px; margin-bottom: 6px; }
.clip .said { color: var(--muted); font-size: 12px; margin: -2px 0 6px; }
.clip .shots { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 5px; }
.clip figure { position: relative; margin: 0; border-radius: 8px; overflow: hidden; background: var(--well); box-shadow: 0 0 0 1px var(--line); container-type: inline-size; }
/* A picture is at most as tall as one of a 16:10 window. One of a narrow window, such as a phone's, is shown whole and
   narrower at that height, so that a strip of them stays low; one of a wide window keeps its own shape. */
.clip img { display: block; width: 100%; height: auto; max-height: 62.5cqi; object-fit: contain; }
/* A time lies over a picture of any page: ink, like what the editor draws on the page itself. */
.clip figcaption { position: absolute; right: 3px; bottom: 3px; padding: 0 4px; border-radius: 4px; background: var(--ink); color: var(--ink-text); font-size: 10.5px; line-height: 16px; font-variant-numeric: tabular-nums; }
.clip .do-clip { display: flex; gap: 2px; margin: 4px -7px 0; }
.clip-note { color: var(--muted); font-size: 12px; padding: 6px 0 2px; }
.item .clip { margin-top: 6px; }
/* On a note's card, smaller: a conversation can hold several clips, and the box to answer in comes after them. */
.item .clip .shots { grid-template-columns: repeat(auto-fill, minmax(58px, 1fr)); }
/* The control that starts a recording is as quiet as the other controls beside it, and like them only its fill changes. */
.rec { height: 28px; min-width: 28px; border-radius: 14px; display: inline-flex; align-items: center; justify-content: center; gap: 5px; flex: none; color: var(--soft); transition: background-color .12s, color .12s; }
.rec:hover { background: var(--fill-hover); color: var(--text); }
.rec[hidden] { display: none; }
.rec.worded { padding: 0 9px 0 7px; font-size: 12.5px; font-weight: 500; }
.answering .clip-slot:not(:empty) { margin-top: 9px; }

/* While the page is recorded, all there is of the editor: glass where the round button waits, with the time and Stop.
   No red: the browser shows its own sign that the tab is shared, and red is for what failed. */
.recording {
  position: fixed; right: 14px; bottom: 14px; z-index: 103; display: none; pointer-events: auto; align-items: center; gap: 8px; height: 34px; padding: 0 12px 0 11px; border-radius: 17px;
  background: var(--glass); -webkit-backdrop-filter: var(--blur); backdrop-filter: var(--blur); color: var(--text); box-shadow: var(--rim), var(--shadow-small);
  font-size: 12.5px; font-weight: 500; white-space: nowrap; transition: background-color .12s;
}
.recording.on { display: inline-flex; }
.recording:hover { background: linear-gradient(var(--fill), var(--fill)), var(--glass); }
.recording:active { background: linear-gradient(var(--fill-hover), var(--fill-hover)), var(--glass); }
.recording .mark { width: 9px; height: 9px; border-radius: 2px; background: var(--ink); flex: none; }
.recording .time { font-variant-numeric: tabular-nums; color: var(--soft); }

/* "Hold to see original" has a line of its own under what changed, the same in the card of a note and of a text: it changes nothing. */
.item .peek { display: flex; margin-top: 8px; }
.item .btn.held, .item .btn.held:hover { background: var(--ink); color: var(--ink-text); transform: none; }
/* The versions of a note: a tab for the element as it was, then one for each version, and the agent's line for the one
   on show. Nothing changes size whichever is on show, so that the card stays still while the person flips through them. */
.versions { margin-top: 8px; }
.versions .tabs { display: flex; align-items: center; gap: 2px; border-radius: 9px; }
.versions .tab { height: 28px; min-width: 28px; padding: 0 9px; border-radius: 7px; font-size: 12.5px; font-weight: 500; font-variant-numeric: tabular-nums; }
.versions .tab:hover { background: var(--fill-hover); }
.versions .tab.on, .versions .tab.on:hover { background: var(--ink); color: var(--ink-text); }
.versions .tab[disabled] { color: var(--faint); cursor: default; }
.versions .tab[disabled]:hover { background: none; }
.versions .tab.not { text-decoration: line-through; }
.versions .tab.busy { animation: pulse 1.2s ease-in-out infinite; }
.versions .hint { margin-left: auto; padding-right: 4px; font-size: 11.5px; color: var(--muted); }
/* The agent's line for a version, asked for in a few words, is shown whole on up to two lines. Two are always kept,
   so that a shorter line does not make the card shorter while the person flips. */
.versions .says { margin-top: 6px; padding: 0 4px; height: 36px; font-size: 12.5px; line-height: 18px; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; }
/* The tab of the version that is in the code now, to try: a dot of ink, the one accent. A tried version has not
   landed, and green is for what landed and for the agent that is there. On the tab on show, which is ink, the dot
   takes the ink's text. */
.versions .tab.live { position: relative; }
.versions .tab.live::after { content: ''; position: absolute; top: 4px; right: 3px; width: 5px; height: 5px; border-radius: 50%; background: var(--ink); }
.versions .tab.live.on::after { background: var(--ink-text); }
/* What a version in the code means for the person, said once under the tabs, by the same dot. */
.item .meta .live { color: var(--text); padding-left: 12px; position: relative; }
.item .meta .live::before { content: ''; position: absolute; left: 1px; top: 5px; width: 6px; height: 6px; border-radius: 50%; background: var(--ink); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ink) 18%, transparent); }
.item .head .btn { height: 22px; margin: -2px -4px -2px auto; padding: 0 5px; }
/* Held, the tabs are what is left of the card over the page: a strip of glass of their own, so that they read on anything. */
.popover.peeking .tabs.held {
  background: var(--glass); -webkit-backdrop-filter: var(--blur-thin); backdrop-filter: var(--blur-thin); box-shadow: var(--rim), var(--shadow-small);
}
.card .ask { width: auto; margin: 0 4px; }
.ask.on .go svg { color: var(--ink); }
/* While it is held, the card stays where it is and makes way for the page under it: only the button that is held is left. */
.popover.peeking { background: transparent; box-shadow: none; -webkit-backdrop-filter: none; backdrop-filter: none; }
.popover.peeking * { visibility: hidden; }
.popover.peeking .held, .popover.peeking .held * { visibility: visible; }
.popover.peeking .held { box-shadow: var(--shadow-small); }
.foot { display: flex; margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--line); }
.btn { height: 28px; padding: 0 12px; border-radius: 14px; background: var(--fill); font-size: 12.5px; font-weight: 500; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; transition: background-color .12s, transform .12s var(--ease); }
.btn:hover { background: var(--fill-hover); }
.btn:active { transform: scale(.97); }
.btn.primary { background: var(--ink); color: var(--ink-text); }
.btn.primary:hover { background: var(--ink-hover); }
.btn.quiet { background: none; color: var(--muted); padding: 0 7px; }
.btn.quiet:hover { color: var(--text); background: var(--fill-hover); }
.btn.danger:hover { color: var(--bad); }
.btn[disabled] { opacity: .4; pointer-events: none; }
.btn svg { width: 14px; height: 14px; }

/* The agent, bottom right: what it is doing, what waits to be sent, and a place to write to it. Dragged by its head, it goes to the left corner or the middle of the bottom edge. */
.dock { position: fixed; right: 12px; bottom: 12px; width: 372px; max-width: calc(100vw - 76px); padding: 4px; border-radius: 18px; display: none; flex-direction: column; gap: 4px; z-index: 100; }
.dock[data-at="left"] { right: auto; left: 12px; }
.dock[data-at="middle"] { left: 0; right: 0; margin: 0 auto; }
.dock[data-moves] > .head { cursor: grab; touch-action: none; user-select: none; -webkit-user-select: none; }
.dock.dragging, .dock.dragging * { cursor: grabbing !important; }
.dock.on { display: flex; }
.rail.off { display: none; }
/* The round button. It keeps its size and place under the pointer: only its glass turns thicker. */
.launcher {
  position: fixed; right: 14px; bottom: 14px; width: 34px; height: 34px; border-radius: 50%; display: none; align-items: center; justify-content: center; pointer-events: auto;
  background: var(--glass-thin); -webkit-backdrop-filter: var(--blur-thin); backdrop-filter: var(--blur-thin); color: var(--text);
  box-shadow: var(--rim), var(--shadow-small); z-index: 100; transition: background-color .12s;
}
.launcher.on { display: flex; }
.launcher:hover { background: var(--glass); }
.launcher:active { background: linear-gradient(var(--fill-hover), var(--fill-hover)), var(--glass); }
.launcher svg { width: 15px; height: 15px; }
.launcher .badge { position: absolute; top: -4px; right: -4px; min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box; border-radius: 8px; background: var(--ink); color: var(--ink-text); font-size: 10px; font-weight: 600; line-height: 16px; text-align: center; font-variant-numeric: tabular-nums; box-shadow: 0 0 0 2px var(--halo); }
.launcher.bad .badge { background: var(--bad); }
.launcher .ring { position: absolute; inset: -4px; border-radius: 50%; border: 2px solid color-mix(in srgb, var(--ink) 18%, transparent); border-top-color: var(--ink); animation: spin .8s linear infinite; }
.dock > .head { display: flex; align-items: center; gap: 2px; min-height: 30px; padding: 0 0 0 2px; }
.agent, .changes { display: inline-flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px; border-radius: 14px; color: var(--muted); font-size: 12.5px; font-weight: 500; white-space: nowrap; min-width: 0; }
/* Where the changes stand is what the line is for: the agent's words give way first. */
.agent { flex: none; min-width: 28px; gap: 7px; }
.changes { flex: none; }
.dock > .head.tight .agent { flex: 0 100 auto; }
.dock > .head.tight .changes { flex: 0 1 auto; overflow: hidden; }
.changes .count { overflow: hidden; text-overflow: ellipsis; }
.changes .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); flex: none; }
.changes svg { width: 13px; height: 13px; flex: none; }
.changes[data-tone="pending"], .changes[data-tone="working"] { color: var(--text); }
.changes[data-tone="pending"] .dot, .changes[data-tone="working"] .dot { background: var(--ink); }
.changes[data-tone="landed"] svg { color: var(--done); }
.changes[data-tone="failed"] { color: var(--bad); }
.dock > .head .btn.clear { height: 28px; padding: 0 7px; font-size: 12px; color: var(--muted); }
.agent .text { overflow: hidden; text-overflow: ellipsis; }
.agent:hover, .changes:hover { background: var(--fill-hover); color: var(--text); }
.agent.on, .agent.busy, .changes.on { color: var(--text); }
.agent.on, .changes.on { background: var(--fill-hover); }
/* How the agent is: a green light when it is there, a ring while it is not listening yet, a faint dot when there is none. */
.agent .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); flex: none; }
.agent.ready .dot { background: var(--live); box-shadow: 0 0 0 3px color-mix(in srgb, var(--live) 22%, transparent); }
.agent.idle .dot { background: none; box-shadow: inset 0 0 0 1.5px var(--muted); }
.changes { font-variant-numeric: tabular-nums; }
.dock > .head .tool { color: var(--muted); }
.thread { display: none; flex-direction: column; min-height: 96px; max-height: min(420px, 58vh); background: var(--paper); border: 1px solid var(--line); border-radius: 14px; overflow: hidden; }
.dock.open .thread { display: flex; animation: arrive .18s var(--ease) both; transform-origin: 50% 100%; }
.pane { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.pane .top { display: flex; align-items: center; gap: 6px; padding: 8px 8px 8px 12px; font-size: 12.5px; color: var(--muted); border-bottom: 1px solid var(--line); min-height: 44px; }
.pane .top b { color: var(--text); font-weight: 500; }
.list { overflow: auto; padding: 4px; flex: 1; min-height: 0; }
.group { display: flex; align-items: center; gap: 6px; padding: 8px 8px 3px; font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); }
.group button { text-transform: none; letter-spacing: 0; font-size: 11.5px; font-weight: 500; color: var(--text); text-decoration: underline; text-decoration-color: var(--line-strong); text-underline-offset: 2px; }
.group button:hover { text-decoration-color: currentColor; }
.row { width: 100%; display: flex; align-items: flex-start; gap: 9px; padding: 7px 8px; border-radius: 10px; text-align: left; }
.row:hover { background: var(--fill-hover); }
.row > svg { width: 14px; height: 14px; margin-top: 2px; color: var(--tone); }
.row .what { flex: 1; min-width: 0; }
.row .what div { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row .what small { color: var(--muted); font-size: 11.5px; }
.row s { color: var(--muted); }
.empty { padding: 26px 18px; color: var(--muted); text-align: center; font-size: 12.5px; line-height: 1.55; }
.help { padding: 10px 12px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; line-height: 1.5; }
.help code, .empty code { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--text); background: var(--fill); padding: 1px 5px; border-radius: 4px; }

.feed { flex: 1; min-height: 0; overflow: auto; padding: 12px; display: flex; flex-direction: column; gap: 6px; }
.line { font-size: 12px; line-height: 1.45; color: var(--muted); display: flex; gap: 8px; align-items: flex-start; }
.line svg { width: 13px; height: 13px; margin-top: 2px; }
.line.person { align-self: flex-end; max-width: 86%; background: var(--fill); color: var(--text); padding: 8px 12px; border-radius: 14px; font-size: 13px; line-height: 1.5; margin: 6px 0 4px; }
.line.say { color: var(--text); font-size: 13px; line-height: 1.55; padding: 2px 0 4px; }
.line.done { color: var(--done); }
.line.failed { color: var(--bad); }
.line.now { color: var(--text); }

.send { width: 100%; height: 36px; padding: 0 14px; border-radius: 14px; background: var(--ink); color: var(--ink-text); display: flex; align-items: center; gap: 10px; font-size: 13px; font-weight: 500; text-align: left; transition: background-color .12s, color .12s; }
.send:hover { background: var(--ink-hover); }
.send:active { transform: scale(.99); }
.send .label { flex: 1; }
/* While a message is being written, the button that sends it is the one that is filled: one at a time. */
.dock.writing .send { background: var(--fill-hover); color: var(--text); }
.dock.writing .send:hover { background: var(--fill-strong); }
/* The box for writing to the agent: two lines to start with, growing to about eight, then it scrolls. Its Send is always in its corner. */
.composer { background: var(--paper); border: 1px solid var(--line-strong); border-radius: 14px; }
.composer:focus-within { border-color: var(--edge-on); }
.composer textarea {
  display: block; width: 100%; height: 52px; min-height: 52px; max-height: 170px; padding: 10px 12px 2px; border: 0; background: none; outline: none; resize: none;
  font: inherit; font-size: 13.5px; line-height: 1.45; color: var(--text);
}
.composer .under { display: flex; align-items: center; gap: 2px; padding: 2px 6px 6px 4px; }
.controls { display: flex; align-items: center; gap: 2px; flex: 1; min-width: 0; }
/* One button for the model and how hard it thinks, and the menu it opens over the card. */
.picker { position: relative; display: inline-flex; min-width: 0; }
.choice { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 7px 0 10px; border-radius: 14px; font-size: 12.5px; font-weight: 500; color: var(--text); white-space: nowrap; min-width: 0; }
.choice:hover, .choice.on { background: var(--fill-hover); }
.choice .effort { color: var(--muted); }
.choice svg { width: 12px; height: 12px; color: var(--muted); }
.menu { position: absolute; left: -5px; bottom: calc(100% + 10px); display: flex; gap: 4px; padding: 4px; border-radius: 14px; z-index: 5; }
.menu.fresh { animation: arrive .16s var(--ease) both; transform-origin: 0 100%; }
.menu .column { display: flex; flex-direction: column; gap: 1px; min-width: 128px; }
.menu .column + .column { border-left: 1px solid var(--line); padding-left: 4px; }
.menu .title { padding: 5px 8px 4px; font-size: 11px; font-weight: 500; color: var(--muted); }
.menu button { display: flex; align-items: center; justify-content: space-between; gap: 14px; height: 28px; padding: 0 8px; border-radius: 10px; font-size: 12.5px; font-weight: 500; color: var(--soft); text-align: left; white-space: nowrap; }
.menu button:hover, .menu button:focus-visible { background: var(--fill-hover); color: var(--text); outline: none; }
.menu button.on { color: var(--text); }
.menu button svg { width: 13px; height: 13px; }
.switch { display: inline-flex; align-items: center; gap: 7px; height: 28px; padding: 0 9px; border-radius: 14px; font-size: 12.5px; font-weight: 500; color: var(--soft); cursor: pointer; user-select: none; }
.switch:hover { background: var(--fill-hover); }
.switch i { width: 24px; height: 14px; border-radius: 7px; background: var(--fill-strong); box-shadow: inset 0 0 0 1px var(--line); position: relative; transition: background-color .12s; flex: none; }
.switch i::after { content: ""; position: absolute; left: 2px; top: 2px; width: 10px; height: 10px; border-radius: 50%; background: #ffffff; box-shadow: 0 1px 2px rgba(0, 0, 0, .3); transition: transform .12s var(--ease); }
.switch.on i { background: var(--ink); }
.switch.on i::after { transform: translateX(10px); background: var(--ink-text); }
.plane { width: 30px; height: 30px; border-radius: 15px; background: var(--fill-hover); color: var(--muted); display: inline-flex; align-items: center; justify-content: center; flex: none; transition: background-color .12s, color .12s; }
.plane:hover { background: var(--fill-strong); }
.plane.ready { background: var(--ink); color: var(--ink-text); }
.plane.ready:hover { background: var(--ink-hover); }

.toast { position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); padding: 9px 14px; border-radius: 14px; font-size: 12.5px; max-width: 440px; display: none; z-index: 101; }
.toast.on { display: block; animation: arrive .18s var(--ease) both; transform-origin: 0 100%; }
/* An explanation of one of the editor's buttons. It takes no click and no focus. */
.tip { position: fixed; z-index: 300; width: max-content; max-width: 288px; padding: 9px 11px; color: var(--text); font-size: 12px; line-height: 1.45; pointer-events: none; }
.tip[hidden] { display: none; }
.tip strong { display: block; font-weight: 600; margin-bottom: 5px; }
.tip .mode { display: flex; gap: 8px; padding: 1px 0; color: var(--muted); }
.tip .mode b { flex: none; width: 22px; font-weight: 600; }
.tip .mode.now { color: var(--text); }
.tip p { margin: 6px 0 0; padding-top: 6px; border-top: 1px solid var(--line); color: var(--soft); }

/* Only what failed and what landed have a colour. */
[data-tone] { --tone: var(--ink); }
[data-tone="landed"] { --tone: var(--done); }
[data-tone="failed"], [data-tone="mismatch"] { --tone: var(--bad); }

/* A card grows in from the part of the page it belongs to, where the editor sets its origin; a menu and the list from what opens them. */
@keyframes arrive { from { opacity: 0; scale: .96; } }
@keyframes fade { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .sheet, .popover, .menu.fresh, .toast.on, .dock.open .thread { animation-name: fade; }
  .rail, .switch i::after, .btn, .rec, .recording { transition: none; }
  .btn:active, .send:active { transform: none; }
}
/* Less transparency: the glass is frosted nearly through. */
@media (prefers-reduced-transparency: reduce) {
  :host(${HOST_TAG}) { --glass: rgba(250, 250, 251, .97); --glass-thin: rgba(250, 250, 251, .95); }
  :host(${HOST_TAG}[${DARK_ATTR}]) { --glass: rgba(30, 30, 34, .97); --glass-thin: rgba(30, 30, 34, .95); }
}
/* More contrast: solid surfaces with a clear edge, and quieter text made stronger. In both tones there is no blur and
   no lit rim, so that rule names both: the dark tone's own block would otherwise outrank it. */
@media (prefers-contrast: more) {
  :host(${HOST_TAG}), :host(${HOST_TAG}[${DARK_ATTR}]) { --blur: none; --blur-thin: none; --rim: 0 0 0 0 transparent; }
  :host(${HOST_TAG}) {
    --glass: #ffffff; --glass-thin: #ffffff; --paper: #ffffff;
    --shadow: 0 0 0 1px #18181b, 0 12px 32px rgba(0, 0, 0, .18); --shadow-small: 0 0 0 1px #18181b, 0 4px 14px rgba(0, 0, 0, .14);
    --line: rgba(24, 24, 27, .35); --line-strong: rgba(24, 24, 27, .6); --fill: rgba(24, 24, 27, .08); --fill-hover: rgba(24, 24, 27, .14);
    --soft: #27272a; --muted: #3f3f46; --hint: #52525b;
  }
  :host(${HOST_TAG}[${DARK_ATTR}]) {
    --glass: #18181b; --glass-thin: #18181b; --paper: #000000; --well: #27272a;
    --shadow: 0 0 0 1px #f4f4f5, 0 12px 32px rgba(0, 0, 0, .5); --shadow-small: 0 0 0 1px #f4f4f5, 0 4px 14px rgba(0, 0, 0, .4);
    --line: rgba(255, 255, 255, .35); --line-strong: rgba(255, 255, 255, .6); --fill: rgba(255, 255, 255, .1); --fill-hover: rgba(255, 255, 255, .16);
    --soft: #e4e4e7; --muted: #d4d4d8; --hint: #bdbdc6;
  }
}
/* A browser that cannot blur what is behind gets a solid fill: seen sharp through a thin one, the page would fight with the words on it. */
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  :host(${HOST_TAG}) { --glass: #fafafb; --glass-thin: #fafafb; }
  :host(${HOST_TAG}[${DARK_ATTR}]) { --glass: #1e1e22; --glass-thin: #1e1e22; }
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
  play: '<path d="M5.4 3.6l6.4 4.4-6.4 4.4z"/>',
  file: '<path d="M4.2 2.6h5l2.6 2.6v8.2H4.2zM9 2.8v2.6h2.6"/>',
  search: '<path d="M7.2 11.4a4.2 4.2 0 100-8.4 4.2 4.2 0 000 8.4zM10.4 10.4l3 3"/>',
  hide: '<path d="M2.2 8s2.1-3.8 5.8-3.8S13.8 8 13.8 8s-2.1 3.8-5.8 3.8S2.2 8 2.2 8z"/><path d="M3.2 12.8l9.6-9.6"/>',
  eye: '<path d="M2.2 8s2.1-3.8 5.8-3.8S13.8 8 13.8 8s-2.1 3.8-5.8 3.8S2.2 8 2.2 8z"/><circle cx="8" cy="8" r="1.8"/>',
  clock: '<circle cx="8" cy="8" r="5.4"/><path d="M8 5.2V8l1.9 1.4"/>',
  record: '<circle cx="8" cy="8" r="5"/><circle cx="8" cy="8" r="1.6"/>',
};

export function icon(name: string): string {
  return `<svg viewBox="0 0 16 16" aria-hidden="true">${paths[name] ?? ''}</svg>`;
}
