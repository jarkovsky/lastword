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

| Option | What it does |
|---|---|
| `agent: false` | The dev server never starts Claude Code. What you send waits for [an agent session of your own](agent.md#use-your-own-session). |
| `agent: { model: 'sonnet' }` | The model for Claude Code: `haiku`, `sonnet`, `opus`, `fable`, or a full model name. |
| `agent: { effort: 'high' }` | How hard it thinks: `low`, `medium`, `high`, `xhigh` or `max`. |
| `agent: { command: '/path/to/claude' }` | The command that starts Claude Code, if it is not `claude`. |
| `direct: false` | Last Word writes nothing into your source files. Every change goes to the agent. |
| `editor: 'cursor'` | The command that opens a file in your code editor. Without it, Last Word looks for one that is running. |
| `root: 'apps/web'` | Next.js only. The folder of the app, if you start `next dev` somewhere else. |

## For one run

These environment variables win over the options above:

| Variable | Same as |
|---|---|
| `LASTWORD_AGENT=off` | `agent: false` |
| `LASTWORD_DIRECT=off` | `direct: false` |
| `LASTWORD_MODEL` | `agent.model` |
| `LASTWORD_EFFORT` | `agent.effort` |
| `LASTWORD_CLAUDE` | `agent.command` |
| `LASTWORD_EDITOR` | `editor` |

`LASTWORD_POLL` is for Next.js with Turbopack. Turbopack waits for the system to tell it of a saved file. A Mac that has run for long can tell seconds late, and some containers and network drives never do. Last Word measures that when the dev server starts. If it takes more than a quarter of a second, it sets `watchOptions.pollIntervalMs` to 300, so that Turbopack looks at the files itself, and says so. That costs some processor time. `LASTWORD_POLL=off` leaves the config alone, a number sets the milliseconds, and a `pollIntervalMs` of your own in the Next.js config always wins. Vite, and Next.js with `--webpack`, need none of this: they are told of each write.

A model or an effort that you pick on the agent's card wins over both. It is kept in `.lastword/settings.json`.

Restart the dev server after you change an option.

## Commands

```sh
npx the-last-word setup    # add Last Word to your Vite or Next.js config
npx the-last-word status   # show the running dev servers and what waits to be done
```

`--no` keeps `npx` from downloading anything. Leave it in: the name `lastword` on npm is not this project.

`setup` takes `--root <dir>` when your app is in another folder. `--mcp`, `--channel` and `--agent-dir` connect [your own agent session](agent.md#use-your-own-session).
