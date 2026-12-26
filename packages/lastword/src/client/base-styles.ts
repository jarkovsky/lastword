import { DARK_ATTR, HOST_TAG, PIN_TAG } from './dom.js';

/** What the round button needs of the styles, and all else builds on. Each tone, light or dark (`tone.ts`), is one block of custom properties. */
export const baseCss = `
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
  --bad: #a51a1a;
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
@keyframes spin { to { transform: rotate(360deg); } }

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
