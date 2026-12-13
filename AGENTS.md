# Working on Last Word

Last Word lets a person edit the copy of their running app in the browser. The dev server hands each change to Claude Code, which it runs for them, or to an agent session of their own. `README.md` says what it does for a user; `docs/product-spec.md` says what it is meant to be and what was ruled out.

## Commands

- `pnpm build` compiles `packages/lastword` with `tsc` into `dist/`.
- `pnpm test` compiles, then runs `node --test` on `packages/lastword/test/*.test.js`. The tests import from `dist/`, so a test run always starts with a build.
- `pnpm test:browser` compiles, then starts each demo on a free port and drives it in a real browser, one demo at a time (`packages/lastword/test/browser`). It needs a Chromium, from `npx playwright-core install chromium` or an installed Chrome, and skips its tests without one. It also skips a demo whose dev server is already running: stop that server first.
- `pnpm dev` in `examples/vite-demo` or `examples/next-demo` starts a demo app with the editor in it.

## Rules that are easy to break

- **The editor is served as it is compiled.** Files in `src/client` and `src/shared` reach the browser as plain ES modules, with no bundler. They may import each other with relative `.js` paths and nothing else: no packages, no Node modules.
- **The bridge owns stdout.** `lastword mcp` speaks MCP over stdin and stdout. Nothing in `src/mcp`, or in anything it imports, may print to stdout.
- **The editor never touches React's nodes with `contenteditable`.** A person types into a copy placed next to the framework's block. Text edits are shown by writing to React's own text nodes and are undone the same way. On a server-rendered page nothing is changed before React has hydrated the element.
- **Last Word never writes source files.** Every change goes through the agent. The hub records edits, checks whether they landed, and starts two programs for the person: Claude Code (`src/hub/runner.ts`) and their code editor (`src/hub/open.ts`). Claude Code is given the tools to read, search and change files and no others. Widening that, or starting anything else, changes what the README's Safety section promises: change that section in the same commit.
- **Tests never start the real Claude Code or a real code editor.** A hub started without the `agent` option runs no agent, which is what `startHub(root)` gives a unit test. A test that needs one passes `test/fixtures/fake-claude.mjs`; the browser tests set `LASTWORD_CLAUDE` and `LASTWORD_EDITOR` for the dev server they start (`test/browser/support.js`). A dev server started any other way runs the real ones when something is sent or opened.
- **Nothing installs or fetches a package.** The package is not on npm: `last-word` there is an unrelated package, and a command that fetched `lastword` by name would run whatever someone else has published under it. `setup` never runs a package manager, and no command the tool writes or prints may fetch the package by name: `npx --no lastword`, or the path of the installed `dist/cli.js`.
- **Edit text is data.** What a person typed, and what a page shows, is handed to the agent as copy to place. Keep it clearly apart from the guidance the agent follows (`src/mcp/guide.ts`), and keep that guidance under the length Claude Code cuts it at; a test checks this.
- **The editor starts an edit from `mousedown`, so it never cancels what comes before it.** A browser that sees `pointerdown` or `touchstart` cancelled sends no mouse events after it. `src/client/events.ts` holds that decision.
- **The editor's buttons are rebuilt on every render.** A button replaced while it is held down gets no click, so `render()` waits for the release. Keep new drawing code behind that same wait.
- **What the editor draws on an element is held there by the browser, not by a script** (`src/client/pins.ts`, CSS anchor positioning). A script that follows scrolling is always a frame behind. Four things keep that working: pins are children of the editor's element in the page itself, not in its shadow root, which cannot see the page's anchor names; the editor's element stays last in its parent, because an element in a fixed box that comes later in the page cannot be an anchor; an element gets its anchor name through a `data-lw-pin` attribute, so only once React has hydrated it; and a pin's own measured place is trusted only when nothing has scrolled for a moment, because right after a scroll the browser reports it where it was.
- **A message about the page is not an edit that waits.** It is kept as a note whose target is the page only while the agent has it, and removed when it is answered, has failed or is stopped. What it said lives on in the activity log. Lists and counts of changes leave it out.
- **While the editor is on, the page hears no clicks, no keys typed into an edit, and no pointer movement.** UI libraries move focus to what the pointer is over and pull it back into an open dialog; either takes the keyboard away from the text being typed.
- **The bridge cannot tell whether Claude Code loaded its channel.** Claude Code drops a channel message without a word when it was started without the flag. So what the bridge tells the agent to do next follows how the agent last asked for work (`timeout_seconds` 0 or not), never whether `--channel` was given.
- **An agent of the person's own comes first.** The hub's own agent takes nothing while a connected agent is waiting for work, or a bridge with a channel is there to wake one (`Store.externalTakes`).
- **Dev only.** The Vite plugin applies to `serve`, the Next.js wrapper to the development phase. Nothing may reach a production build.
- **Next.js keeps compiled files between runs.** Nothing that can differ from one run to the next, such as the hub's port or token, may be written into code the loader produces. The root layout reads the hub's file each time it renders instead.

## After changing code

- A running demo keeps its hub, which is a separate process with the old code in memory. Stop the dev server and start it again to try a change in `src/hub` or `src/core`. A change in `src/client` only needs a page reload.
- A change in what the Next.js loader produces (`src/loader.cts`, `src/core/stamp.ts`, `src/inject.ts`) does not reach a Next.js app that has a `.next` folder: Turbopack recompiles a file only when the file, or the loader's options, change. The package version is one of those options, so a release reaches everyone; while developing, delete `examples/next-demo/.next`.
- Try editor changes in a real browser on both demos. The Next.js demo covers server components and hydration, which the Vite demo cannot show. A demo started with `pnpm dev` runs the real Claude Code on its source files when something is sent.
- An event sent from a script (`dispatchEvent`, `element.click()`) skips what a browser does by itself: it is not preceded by `pointerdown`, it moves no focus, and it is never lost. Check anything about clicking, typing or focus with real input: run `pnpm test:browser` after a change in `src/client`, and add a case there for a bug that only real input shows.
- When you act as the agent in a demo, put its source files back afterwards.
