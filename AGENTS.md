# Working on Last Word

Last Word lets a person edit the text of their running React app in the browser. A plain change of words is written into the source file by the dev server itself. Everything else goes to Claude Code, which it runs, or to an agent session of the person's own.

[README.md](README.md) says what it does for a user. [docs/decisions.md](docs/decisions.md) says what it is meant to be and what was ruled out.

## Commands

Run these in the root of the repository.

| | |
|---|---|
| `pnpm build` | Compile `packages/lastword` with `tsc -b` into `dist/` |
| `pnpm test` | Compile, then run the unit tests. They import from `dist/`. |
| `pnpm test:browser` | Compile, then drive both demos in a real browser |
| `node test/installed/run.js <package.tgz> vite@7`, in `packages/lastword` | Install the packed package in a new app and try it there. Pack it with `npm pack`. |
| `pnpm dev`, in `examples/vite-demo` or `examples/next-demo` | Start a demo with the editor in it |

The browser tests need a Chromium: an installed Chrome, or `pnpm --filter the-last-word exec playwright-core install --no-shell chromium`. Without one they are skipped, or fail when `LASTWORD_REQUIRE_BROWSER` is 1. Each test file runs on a copy of its demo, in the git-ignored `.demos`, so a demo you are running can stay up.

## Where things are

In `packages/lastword/src`:

| | |
|---|---|
| `vite.ts`, `next.ts`, `loader.cts`, `inject.ts` | The plugins: they stamp JSX with its place in the code and put the editor in the page |
| `follow.ts`, `webpack.ts` | How a dev server hears from the hub of each file that was written |
| `sheets.ts` | How Vite puts style sheets in the page and takes them out, made to fit changes of components |
| `core/` | Stamping, and finding and changing the place where a text is written |
| `hub/` | The local server that a dev server starts. It keeps the changes, writes files and runs Claude Code |
| `client/` | The editor in the page. A page loads `start.ts`, which brings in the rest |
| `shared/` | Types and words that the page and the hub share |
| `agent/` | What every agent is handed and told |
| `mcp/` | The bridge that an agent session of the person's own starts |
| `cli.ts`, `commands/` | The `lastword` command |

Unit tests are in `packages/lastword/test`, browser tests in `test/browser` below it. `test/installed` tries the package as npm serves it.

`packages/lastword/scripts` makes a release. [CONTRIBUTING.md](CONTRIBUTING.md#release) says how.

## Rules that always hold

**The editor is served as it is compiled.** Files in `src/client` and `src/shared` reach the browser as plain ES modules, without a bundler. They import each other by relative `.js` paths and nothing else. Node's types are left out when they compile, so a use of Node fails there. An import of a package compiles, and then breaks the page.

**The bridge owns stdout.** `lastword mcp` speaks MCP over it. Nothing in `src/mcp`, or in what that imports, may print there.

**Two packages are installed with this one**, the parser and `magic-string`, because what it brings lands in someone's lockfile. The MCP SDK is for the tests only; `src/mcp/stdio.ts` speaks the few messages needed. Test: "the parser and the text patcher are all that is installed with it".

**The package is `the-last-word`; the command is `lastword`.** `npx lastword` in a project without the package would fetch whatever npm holds under that name, which is not ours. So whatever the tool or the docs print uses `npx the-last-word`, and what it writes uses the path of the installed `dist/cli.js`. The name is kept in `PACKAGE` in `src/shared/protocol.ts`. `setup` never runs a package manager.

**Development only.** Nothing may reach a production build. The Vite plugin applies to `serve`, the Next.js wrapper to the development phase. Both stay out of Storybook, which reads the config in that same phase, and the Vite plugin stays out of Vitest.

**Next.js keeps compiled files between runs.** So nothing that differs from run to run, such as the hub's port or token, may be written into code the loader produces. The root layout reads the hub's file at each render.

**A browser that a program drives gets no editor** (`driven` in `src/client/start.ts`). End-to-end tests and an agent's screenshots must meet the app as it is. A script of yours that needs the editor sets `localStorage['lastword:driven'] = '1'`, as `Demo.open` does in the browser tests.

**The editor never touches React's nodes with `contenteditable`.** A person types into a copy placed next to the framework's block (`src/client/typing.ts`). An edit is shown by writing to React's own text nodes, and undone the same way. On a server-rendered page nothing changes before React has hydrated the element.

**Tests never start the real Claude Code or a real code editor.** `startHub(root)` runs no agent and writes no source file, unless the test passes `agent` or `direct`. A test that needs an agent passes `test/fixtures/fake-claude.mjs`. The browser tests set `LASTWORD_CLAUDE` and `LASTWORD_EDITOR`. A dev server you start any other way runs the real ones.

**When in doubt, write nothing.** Only two things are ever written into source files, each only when certain. [Writing source files](docs/internals/writing-code.md) says which, and what makes each certain.

## Before you change…

| | Read |
|---|---|
| `src/core`, or how a file is found, written, copied or put back | [Writing source files](docs/internals/writing-code.md) |
| Notes, markers, versions, or trying a version | [Notes and versions](docs/internals/notes-and-versions.md) |
| Recording the page | [Clips](docs/internals/clips.md) |
| Anything drawn, clicked, typed or focused in the page | [The editor's interface](docs/internals/editor-ui.md) |
| What is started, what an agent is told, the server, the bridge | [The agent, the bridge and the local server](docs/internals/agent-and-safety.md) |
| How a write reaches the dev server and the page, or what the editor waits for | [Telling the dev server of a write](docs/internals/telling.md) |
| The README | Its animations show the real editor. When what they show has changed, record them again. |
| A promise to the user | [What Last Word writes](docs/what-it-writes.md) and [Safety](docs/safety.md), in the same commit |

## After a change

- **In `src/client`:** compile, and reload the page. Its scripts are at an address that names the build, so a browser never shows an older one.
- **In `src/hub` or `src/core`:** stop the demo and start it again. The hub is a process of its own, with the old code in memory.
- **In what the Next.js loader produces** (`src/loader.cts`, `src/core/stamp.ts`, `src/inject.ts`): delete `examples/next-demo/.next` too. Turbopack compiles a file again only when the file or the loader's options change. The package version is one of those options, so a release reaches everyone.
- **In the editor:** try both demos in a real browser. Only the Next.js demo has server components and hydration. Then run `pnpm test:browser`.
- **Check clicking, typing and focus with real input.** An event sent from a script (`element.click()`) has no `pointerdown` before it, moves no focus and is never lost. Add a browser test for a bug that only real input shows.
- **A demo runs the real Claude Code on its own source files** when you send something. Put them back afterwards, also when you acted as the agent yourself.
- **If a user would notice**, add a line to [CHANGELOG.md](CHANGELOG.md).
