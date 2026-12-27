# Last Word

Edit the text of your running React app in the browser. The change is written to your source files.

Click a text and retype it. If Last Word is certain where the text is written, it changes the file itself. If it is not certain, or you ask for something other than new words, it hands the change to Claude Code and shows you the result on the page.

It runs only in development, with Vite or the Next.js App Router.

![A heading retyped on a page, with a card that shows the words before and after, and a Send button.](docs/images/editor.png)

## Try it

You need Node.js 22.18 or newer in the 22 line, or 24.11 and newer, and [pnpm](https://pnpm.io).

```sh
git clone https://github.com/jarkovsky/lastword.git
cd lastword
pnpm install
pnpm build
cd examples/vite-demo
pnpm dev
```

Open http://localhost:5187 and press <kbd>Alt</kbd>+<kbd>E</kbd> (<kbd>Option</kbd>+<kbd>E</kbd> on a Mac). Click the heading, type something better, and press <kbd>Enter</kbd>. Then press **Send**.

Run `git diff`. Your words are in `src/App.tsx`, and nothing else has changed. `git checkout src` puts the demo back.

Notes and versions need [Claude Code](https://code.claude.com), installed and signed in. They run on your own plan.

## Add it to your app

Last Word is not on npm. Do not install `lastword` or `last-word` by name: neither is this project. Install it from your clone, in the folder of your app:

```sh
npm install -D /path/to/lastword/packages/lastword
npx the-last-word setup
```

`setup` adds the plugin to your Vite or Next.js config. If it does not recognise the file, it changes nothing and prints the lines to add. You can also add them yourself:

```ts
// vite.config.ts
import lastWord from 'the-last-word/vite';

export default defineConfig({
  plugins: [lastWord(), react()],
});
```

```ts
// next.config.ts
import { withLastWord } from 'the-last-word/next';

export default withLastWord(nextConfig);
```

Start your dev server and open the app. A small round button sits in the corner. Click it, or press <kbd>Alt</kbd>+<kbd>L</kbd>, to show the editor and to hide it again.

## What you can do

- **[Retype any text](docs/editing.md)** where it stands. Text that comes from a database or an API is locked, so you cannot change it by mistake.
- **[Pin a note](docs/notes.md)** to any element: "make this lighter", "add a third plan". Claude Code carries it out. You answer, keep or reject the result.
- **[Compare versions](docs/versions.md)** of a text or an element in the page, and keep the one you like.
- **[Record a clip](docs/notes.md#show-the-agent-what-happens)** to show the agent what you mean when words are not enough.
- **[See where every change stands](docs/statuses.md)**, on the element itself and in one list for all pages.

## What it writes and runs

Last Word lives in your dev server, writes to your files and starts an agent. So it is strict about what it may do:

- It writes the words of a text you retyped, and only when it is certain of the place.
- It can undo what its Claude Code did for a note, and only when nothing has touched those files since.
- It never commits.
- Claude Code gets tools to read, search and change files. It cannot run commands or browse the web.
- Its local server listens on your machine only, and needs a secret token.
- Production builds contain nothing of it.

Every change goes to the agent instead if you set `direct: false`. No agent is started if you set `agent: false`.

Read [What Last Word writes](docs/what-it-writes.md) for the exact conditions, and [Safety](docs/safety.md) for the rest.

## Requirements and limits

- React, with Vite 8 or Next.js 16 (App Router).
- Text in your components, your data files, Markdown and MDX. Not in translation files or a CMS.
- Chrome or Edge. Other browsers were not tried.
- Claude Code for notes, for versions, and for a text whose place is not certain. [Another agent](docs/agent.md#another-agent) can do that work too.
- It installs two packages: a parser and a text patcher.

[Limits](docs/limits.md) has the whole list.

## Documentation

| | |
|---|---|
| [Editing text](docs/editing.md) | The tools, the keys, and the agent's card |
| [Notes](docs/notes.md) | Asking for more than new words |
| [Versions](docs/versions.md) | Trying several before you keep one |
| [Statuses](docs/statuses.md) | What each line on a change means |
| [The agent](docs/agent.md) | Claude Code, or an agent session of your own |
| [Configuration](docs/configuration.md) | Options, environment variables and commands |
| [What Last Word writes](docs/what-it-writes.md) | When it changes a file itself |
| [Safety](docs/safety.md) | What it runs, reads and keeps |
| [Limits](docs/limits.md) | What it works with |
| [Decisions](docs/decisions.md) | What it is meant to be, and what was ruled out |

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) says how to set up, test and send a change. To report a security problem, see [SECURITY.md](SECURITY.md). What changed between versions is in the [changelog](CHANGELOG.md).

## Licence

[MIT](LICENSE)
