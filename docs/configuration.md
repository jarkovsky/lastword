# Configuration

Last Word works without any options. Pass them where you add the plugin:

```ts
// vite.config.ts
import lastWord from 'the-last-word/vite';

export default defineConfig({
  plugins: [lastWord({ editor: 'cursor' }), react()],
});
```

```ts
// next.config.ts
import { withLastWord } from 'the-last-word/next';

export default withLastWord(nextConfig, { editor: 'cursor' });
```

Restart the dev server after you change an option.

## Options

| Option | Default | What it does |
|---|---|---|
| `agent` | `true` | `false` keeps the dev server from starting Claude Code. What you send waits for [an agent session of your own](agent.md#use-your-own-session). |
| `agent.model` | Claude Code's own | The model for Claude Code: `haiku`, `sonnet`, `opus`, `fable`, or a full model name. |
| `agent.effort` | Claude Code's own | How hard it thinks: `low`, `medium`, `high`, `xhigh` or `max`. |
| `agent.command` | `claude` | The command that starts Claude Code. |
| `direct` | `true` | `false` keeps Last Word from writing into your source files. Every change goes to the agent. |
| `editor` | the one that is running | The command that opens a file in your code editor, such as `cursor`. |
| `root` | where `next dev` starts | Next.js only. The folder of the app. |
| `origins` | none | Other names you open your app under, such as `['app.test']`. `*.app.test` takes every subdomain. See [below](#when-your-app-has-a-name-of-its-own). |

A model or an effort that you pick on the agent's card wins over the config and the environment. It is kept in `.lastword/settings.json`.

## Environment variables

They hold for one run, and win over the options above.

| Variable | Same as |
|---|---|
| `LASTWORD_AGENT=off` | `agent: false` |
| `LASTWORD_DIRECT=off` | `direct: false` |
| `LASTWORD_MODEL` | `agent.model` |
| `LASTWORD_EFFORT` | `agent.effort` |
| `LASTWORD_CLAUDE` | `agent.command` |
| `LASTWORD_EDITOR` | `editor` |
| `LASTWORD_POLL` | See [below](#when-turbopack-shows-a-change-late). |

## When your app has a name of its own

The editor works in a page that your own machine serves: one opened as `localhost`, as a name that ends in `.localhost`, or by an address of your machine. Last Word's local server refuses a page of any other site, so that no website can read your project through it or make it write.

If you open your app under another name, such as `https://app.test`, list that name in `origins`. Names that your dev server's config already allows are taken along: `server.allowedHosts` in Vite, and `allowedDevOrigins` in Next.js.

## When Turbopack shows a change late

This is for Next.js with Turbopack only. Vite, and Next.js with `--webpack`, are told of each write.

Turbopack waits for the system to tell it of a saved file. A Mac that has run for long can tell seconds late, and some containers and network drives never do. Last Word measures that when the dev server starts. If it takes more than a quarter of a second, it sets `watchOptions.pollIntervalMs` to 300, so that Turbopack looks at the files itself, and says so in the terminal. That costs some processor time.

| To | Set |
|---|---|
| Leave the Next.js config alone | `LASTWORD_POLL=off` |
| Choose the milliseconds | `LASTWORD_POLL=500` |

A `pollIntervalMs` of your own in the Next.js config always wins.

## Commands

```sh
npx the-last-word setup     # add Last Word to your Vite or Next.js config
npx the-last-word status    # show the running dev servers and what waits to be done
```

| Flag | What it does |
|---|---|
| `--root <dir>` | The folder of your app, if it is not the one you are in. |
| `setup --mcp` | Also connects [an agent session of your own](agent.md#use-your-own-session). |
| `setup --channel` | The same, and what you send [wakes the session](agent.md#wake-an-idle-session) when it is idle. Experimental. |
| `setup --agent-dir <dir>` | Where your agent is started, if not the root of the repository. |

Once it is installed, the shorter `lastword` works too in the scripts of your `package.json`.
