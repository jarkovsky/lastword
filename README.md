<h1 align="center">Last Word</h1>

<p align="center">Edit your React app right in the browser. It lands in your code.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/the-last-word"><img alt="npm version" src="https://img.shields.io/npm/v/the-last-word?color=111"></a>
  <a href="https://github.com/jarkovsky/lastword/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/jarkovsky/lastword/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/npm/l/the-last-word?color=111"></a>
</p>

<p align="center">
  <img src="docs/images/retype.webp" width="830" alt="A headline is clicked on a running page and retyped. When it is sent, the same line changes in src/App.tsx.">
</p>

Your agent writes the first draft. You get the last word.

Click a text on your running page and retype it. Last Word writes it to the source file, on the right line, at once. No prompt, no waiting. For anything more than words, leave a note and [Claude Code](https://code.claude.com) builds it.

## Installation

```sh
npm install -D the-last-word
npx the-last-word setup
```

Start your dev server, open your app, and press <kbd>⌥</kbd> <kbd>E</kbd> (<kbd>Alt</kbd> <kbd>E</kbd>). That's it.

> Works with **Vite 6+** and **Next.js 15.3+** (App Router), on Node.js 22.18+ or 24.11+. It runs in development only. Your production build contains nothing of it.

## Retype any text

Press <kbd>⌥</kbd> <kbd>E</kbd>, click a text, and type. <kbd>⌘</kbd> <kbd>↵</kbd> sends it to your code.

Last Word knows where each text is written: in JSX, in a prop, in a list of objects, in Markdown. When it is certain, it changes the file itself. When it is not, Claude Code does. Text from a database or an API is locked, so you never edit data by mistake.

[More about editing →](docs/editing.md)

## Leave a note

<p align="center">
  <img src="docs/images/note.webp" width="830" alt="A note on a button says: Make this an email sign-up. Claude Code adds the field, and the note is resolved.">
  <br><sub>Staged with prepared changes, without the wait for Claude Code.</sub>
</p>

Press <kbd>⌥</kbd> <kbd>N</kbd>, click anything, and say what should change. Claude Code does it while you stay on the page.

Not quite right? Answer it. Changed your mind? **Reject** puts your code back as it was.

[More about notes →](docs/notes.md)

## Compare versions

<p align="center">
  <img src="docs/images/versions.webp" width="830" alt="A note asks for versions of a page's opening. Three are flipped through with the arrow keys, and one is kept.">
  <br><sub>Staged with prepared changes, without the wait for Claude Code.</sub>
</p>

Can't decide? Ask for up to four versions of an element and flip through them with <kbd>←</kbd> <kbd>→</kbd>. Each one is real code in your running app. Keep the one you like.

[More about versions →](docs/versions.md)

## Safe by default

- **It writes only when it is certain.** And it never commits, so `git diff` shows you everything.
- **Claude Code can read and change files.** It cannot run commands or browse the web.
- **Last Word sends nothing anywhere.** No account, no API key, no telemetry. Only Claude Code goes online, on the plan you already have.

[What it writes →](docs/what-it-writes.md) · [Safety →](docs/safety.md)

## Manual setup

`setup` adds one line to your config. You can also do it yourself:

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

## Documentation

- [Editing text](docs/editing.md)
- [Notes](docs/notes.md)
- [Versions](docs/versions.md)
- [The agent](docs/agent.md), and [using your own](docs/agent.md#use-your-own-session)
- [Configuration](docs/configuration.md)
- [Statuses](docs/statuses.md): what a change says, and what to do about it
- [Limits](docs/limits.md): what it works with
- [What it writes](docs/what-it-writes.md) and [Safety](docs/safety.md)
- [Changelog](CHANGELOG.md)

## Contributing

Thank you for considering it. Start with the [contribution guide](CONTRIBUTING.md). Report security problems [privately](SECURITY.md).

## License

Last Word is open source under the [MIT license](LICENSE).
