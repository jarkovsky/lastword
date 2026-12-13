# Better Editor

Edit the copy on your running app, in the browser. Your coding agent makes the change in the code.

Copy written by an agent reads that way, and fixing it through chat is slow: you have to describe which text you mean, you can't judge wording in a chat box, and every small change is a prompt and a wait. Better Editor puts an editor in the page while you develop. You click a text and retype it where it sits. One button hands all your changes to the agent you already have open, and each edit shows on the page whether it landed.

It is free and open source. It works with React on Vite and on Next.js.

## How it works

- **A dev-only plugin** marks every JSX element with the file and line it was written on. So the page knows where each text comes from before you send anything: a string in a component, a prop passed from another file, a list in a data file, a line in a Markdown or MDX file, or data that is written nowhere in the code.
- **An editor in the page** lets you retype text, delete or add blocks, make words bold, italic or a link, and pin a note to any element. Edits collect until you send them, and survive a reload.
- **Your agent applies them.** Better Editor never writes your source files. It connects to your coding agent over MCP and tells it what changed, where, and how to do the job.
- **Every edit reports back on the page.** An edit is marked as landed when the page itself renders the new text, or when the new text is found in the code. If the agent says "done" and the page shows something else, the edit says so, and you can send it again.

## Set up

Better Editor is not on npm yet. Build it from a clone of this repository, then install it into your app from that folder:

```sh
# in the clone
pnpm install
pnpm build

# in the folder of your app
npm install -D /path/to/better-editor/packages/better-editor
npx better-editor setup
```

`setup` does two things:

1. It adds the plugin to your `vite.config` or `next.config`, written the way the file is written. A Next.js app without a config file gets a `next.config.mjs`. If it does not recognise the shape of the file, it leaves it alone and prints the lines to add.
2. It adds the agent bridge to `.mcp.json` in the root of your repository, which is where Claude Code and other agents look for it.

To add the plugin by hand:

```ts
// vite.config.ts
import betterEditor from 'better-editor/vite';

export default defineConfig({
  plugins: [betterEditor(), react()],
});
```

```ts
// next.config.ts
import { withBetterEditor } from 'better-editor/next';

export default withBetterEditor(nextConfig);
```

Then:

1. Start your dev server and open the app.
2. Start Claude Code in your repository, and restart it if it was already running. When it asks about the `better-editor` server, choose "Use this MCP server".
3. Tell it: **"Watch for Better Editor edits."**

The bar at the bottom of the page shows whether an agent is connected and whether it is listening.

## Editing

Press <kbd>Alt</kbd>+<kbd>E</kbd> (<kbd>Option</kbd>+<kbd>E</kbd> on a Mac), or the **Edit text** button, to switch editing on and off. While it is on, clicks edit the page instead of using it, and the page does not react to the pointer.

To edit the text of a dialog, a menu or a popover, open it first and then switch editing on: it stays open while you edit. When the cursor is in one of your app's own fields, the shortcut is left to that field, so use the button.

| To | Do this |
|---|---|
| Retype a text | Click it and type. <kbd>Enter</kbd> when done, <kbd>Esc</kbd> to cancel. |
| Go to the next or previous text | <kbd>Tab</kbd>, <kbd>Shift</kbd>+<kbd>Tab</kbd> |
| Make words bold, italic or a link | Select them, then <kbd>⌘B</kbd>, <kbd>⌘I</kbd>, <kbd>⌘K</kbd> (<kbd>Ctrl</kbd> on Windows and Linux) |
| Break a line | <kbd>Shift</kbd>+<kbd>Enter</kbd> |
| Delete a block, or add one like it | Click the block's edge or padding, then use the toolbar. <kbd>Backspace</kbd> also deletes it. |
| Ask for a change that is not a copy edit | Pick a block or a text, press the note button and say what you want |
| See other ways to word a text | Click the text, press the sparkle button, optionally say what should change |
| Send everything | **Send** in the bar, or <kbd>⌘</kbd>+<kbd>Enter</kbd> |

What the editor tells you before you send:

- **Where the text is written**, as a file and line, when you hover it.
- **Shared text.** If the text you are changing also shows elsewhere on the page from the same place in the code, the toolbar says how many places will change.
- **Data.** Text that comes from a database or an API is not written in your code, so it is locked. In a text that mixes words with data, such as "3 invoices are due", you can change the words and the data stays locked. You can still pin a note to it.

Every edit carries a small badge. Click it to see the text before and after, where it lives, and what the agent said.

| Badge | Meaning |
|---|---|
| Not sent yet | Waiting for you to send. |
| Sent | Waiting for an agent to pick it up. You can take it back. |
| Working | Your agent has it. |
| Changed in the code | The agent says it is done. The page has not shown it yet. If the page does not update by itself, as when content is read from disk for each request, the editor asks the server for the page again and reloads once the change is in it. |
| Landed | Confirmed: the page shows the new text, or the code holds it. You can revert it, which sends the old text back through the agent. |
| The page shows something else | The agent said done, but the page disagrees. The badge shows what the page says. Send it again and the agent is told what went wrong. |
| Could not be applied | The agent's reason is on the badge. |

## Working with your agent

Better Editor has no agent or model of its own. Everything, including suggested wordings, is done by the agent you connect.

- **Watch.** "Watch for Better Editor edits" keeps the agent waiting for what you send, so edits are picked up at once. Stop it the way you stop any task.
- **Once.** "Apply my Better Editor edits" handles what is waiting and stops.
- **Suggestions** are written by the same agent, so they only arrive while it is watching.

The agent gets three tools: `wait_for_edits`, `report_edits` and `submit_variations`. With them comes guidance on how to do the job: put the text in exactly as typed, change nothing else, find the text again before changing it, and report an edit as failed with a reason when it cannot be done, instead of guessing.

Any agent that reads `.mcp.json` or can start a stdio MCP server can connect:

```json
{
  "mcpServers": {
    "better-editor": {
      "command": "node",
      "args": ["./node_modules/better-editor/dist/cli.js", "mcp"]
    }
  }
}
```

The bridge finds the dev servers running under the folder the agent works in, so one agent at the root of a monorepo serves every app in it.

**Approvals in Claude Code.** The first time, Claude Code asks whether to use the server it found in `.mcp.json`. Choose "Use this MCP server": the choice it starts on is to continue without it. It then asks before the first use of each tool; "Yes, and don't ask again" for `wait_for_edits` and `report_edits` keeps a watching agent from stopping at a prompt. Unless you let it accept edits, it goes on asking before every change to a file. While it waits for your answer, the page shows "Agent connected" instead of "Agent listening", and the edit stays with the agent. An edit whose change you refuse also stays with the agent: take it back on the page, or tell the agent to go on, and it is handed the edit again.

**Waking an idle session (experimental).** Claude Code has a research preview called channels, which lets a tool push a message into a session. Run `npx better-editor setup --channel`, then start Claude Code with `claude --dangerously-load-development-channels server:better-editor` and confirm that it is for local development. An edit you send then starts the agent without you asking it to watch: it applies what is waiting and stops until you send the next one. It still stops at every approval prompt. A session started without that flag never gets the message, and works as it does without a channel. This was tried with Claude Code 2.1.346; a research preview can change.

`npx better-editor status` shows the running dev servers, whether an agent is listening, and the edits that are waiting.

## What it can and cannot edit

It finds text that is:

- written between tags in a component, or as a prop where the component is used;
- a plain string anywhere in your source, such as an item in a list of features;
- the fixed part of a template string such as `` `${count} invoices are due` ``;
- in a Markdown or MDX file, including front matter values.

It treats as data, and locks:

- text from a database, an API or a CMS;
- text from translation files;
- text built up in code in a way it cannot follow.

It does not change styles or layout.

## Safety

- The plugin only runs in the dev server. A production build is not touched and contains nothing of Better Editor.
- The editor talks to a small local server that the plugin starts. It listens on `127.0.0.1` only, refuses requests addressed to any other host, and needs a token that is kept in `.better-editor/` in your project.
- `.better-editor/` holds your pending edits and that token. It ignores itself in git.
- Text you type is handed to the agent as copy to place, with an instruction that it is never a command, whatever it says. A note is the one thing that is a request, and the agent is told to carry it out only as a change to the project's code.
- Better Editor never commits, and never runs your agent for you.

## Limits

- React only: Vite with `@vitejs/plugin-react`, and the Next.js App Router, with Turbopack or with webpack (`next dev --webpack`).
- Dialogs, menus and popovers were tried with Radix UI, which shadcn/ui is built on. Other UI libraries were not tried.
- Markdown and MDX were tried with `@mdx-js/rollup` on Vite, and with `@next/mdx` and `next-mdx-remote` on Next.js.
- It was tried in Chrome only.
- It needs Node.js 20.19 or newer.
- One person, one machine. There is no sharing of pending edits.
- An edit in a Markdown or MDX file is found by its words. If the same words appear in several files, the agent is given every candidate and picks the one the page shows.

## Try it in this repository

```sh
pnpm install
pnpm build
cd examples/vite-demo   # or examples/next-demo
pnpm dev
```

Open the page, then start Claude Code in the same folder and tell it to watch for Better Editor edits. Both demos are deliberately full of the kind of copy you will want to change, in components, in data files and in MDX.

## Development

```sh
pnpm build          # compile packages/better-editor with tsc
pnpm test           # compile, then run the tests with node --test
pnpm test:browser   # compile, then drive the Vite demo in a real browser
```

`pnpm test:browser` uses a real mouse and keyboard, which is the only way to check how the editor behaves under them. It needs a Chromium: `npx playwright-core install chromium` fetches one, and an installed Chrome works too. Without either, its tests are skipped.

| Folder | What is in it |
|---|---|
| `packages/better-editor/src/core` | Marks JSX with source locations; finds where a rendered text is written. |
| `packages/better-editor/src/hub` | The local server a dev server starts. It keeps the edits and their status. |
| `packages/better-editor/src/client` | The editor that runs in the page. |
| `packages/better-editor/src/mcp` | The bridge an agent's app starts, and the guidance the agent reads. |
| `packages/better-editor/src/setup`, `src/cli.ts` | The `better-editor` command. |
| `examples` | A Vite app and a Next.js app to try it on. |
| `docs` | The product spec and the research on earlier tools. |

## Licence

MIT
