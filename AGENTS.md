# Working on Better Editor

Better Editor lets a person edit the copy of their running app in the browser and hands each change to their coding agent. `README.md` says what it does for a user; `docs/product-spec.md` says what it is meant to be and what was ruled out.

## Commands

- `pnpm build` compiles `packages/better-editor` with `tsc` into `dist/`.
- `pnpm test` compiles, then runs `node --test` on `packages/better-editor/test/*.test.js`. The tests import from `dist/`, so a test run always starts with a build.
- `pnpm test:browser` compiles, starts the Vite demo on a free port and drives it in a real browser (`packages/better-editor/test/browser`). It needs a Chromium, from `npx playwright-core install chromium` or an installed Chrome, and skips its tests without one.
- `pnpm dev` in `examples/vite-demo` or `examples/next-demo` starts a demo app with the editor in it.

## Rules that are easy to break

- **The editor is served as it is compiled.** Files in `src/client` and `src/shared` reach the browser as plain ES modules, with no bundler. They may import each other with relative `.js` paths and nothing else: no packages, no Node modules.
- **The bridge owns stdout.** `better-editor mcp` speaks MCP over stdin and stdout. Nothing in `src/mcp`, or in anything it imports, may print to stdout.
- **The editor never touches React's nodes with `contenteditable`.** A person types into a copy placed next to the framework's block. Text edits are shown by writing to React's own text nodes and are undone the same way. On a server-rendered page nothing is changed before React has hydrated the element.
- **Better Editor never writes source files.** Every change goes through the agent. The hub only records edits and checks whether they landed.
- **Edit text is data.** What a person typed, and what a page shows, is handed to the agent as copy to place. Keep it clearly apart from the guidance the agent follows (`src/mcp/guide.ts`), and keep that guidance under the length Claude Code cuts it at; a test checks this.
- **The editor starts an edit from `mousedown`, so it never cancels what comes before it.** A browser that sees `pointerdown` or `touchstart` cancelled sends no mouse events after it. `src/client/events.ts` holds that decision.
- **The editor's buttons are rebuilt on every render.** A button replaced while it is held down gets no click, so `render()` waits for the release. Keep new drawing code behind that same wait.
- **While the editor is on, the page hears no clicks, no keys typed into an edit, and no pointer movement.** UI libraries move focus to what the pointer is over and pull it back into an open dialog; either takes the keyboard away from the text being typed.
- **The bridge cannot tell whether Claude Code loaded its channel.** Claude Code drops a channel message without a word when it was started without the flag. So what the bridge tells the agent to do next follows how the agent last asked for work (`timeout_seconds` 0 or not), never whether `--channel` was given.
- **Dev only.** The Vite plugin applies to `serve`, the Next.js wrapper to the development phase. Nothing may reach a production build.
- **Next.js keeps compiled files between runs.** Nothing that can differ from one run to the next, such as the hub's port or token, may be written into code the loader produces. The root layout reads the hub's file each time it renders instead.

## After changing code

- A running demo keeps its hub, which is a separate process with the old code in memory. Stop the dev server and start it again to try a change in `src/hub` or `src/core`. A change in `src/client` only needs a page reload.
- A change in what the Next.js loader produces (`src/loader.cts`, `src/core/stamp.ts`, `src/inject.ts`) does not reach a Next.js app that has a `.next` folder: Turbopack recompiles a file only when the file, or the loader's options, change. The package version is one of those options, so a release reaches everyone; while developing, delete `examples/next-demo/.next`.
- Try editor changes in a real browser on both demos. The Next.js demo covers server components and hydration, which the Vite demo cannot show.
- An event sent from a script (`dispatchEvent`, `element.click()`) skips what a browser does by itself: it is not preceded by `pointerdown`, it moves no focus, and it is never lost. Check anything about clicking, typing or focus with real input: run `pnpm test:browser` after a change in `src/client`, and add a case there for a bug that only real input shows.
- When you act as the agent in a demo, put its source files back afterwards.
