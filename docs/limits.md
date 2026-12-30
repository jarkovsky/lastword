# Limits

## What it works with

- React, with Vite 6 or newer, or with the App Router of Next.js 15.3 or newer (Turbopack or webpack). Each release is installed in a new app on every one of these and tried there.
- With Vite, apps that start from an `index.html`. It was not tried with frameworks that render the page on a server, such as TanStack Start or React Router in framework mode.
- Vite and webpack are told of each file Last Word writes, so a change is on the page at once. Turbopack cannot be told: it shows a change when the system tells it of the file, or when it looks itself ([`LASTWORD_POLL`](configuration.md)). With Vite's `experimental.bundledDev` it is the same.
- Node.js 22.18 or newer in the 22 line, or 24.11 and newer.
- Chrome and Edge. It was not tried in other browsers. There, clips are missing, and markers may trail a little when the page scrolls.
- macOS, Linux and Windows. It is developed on macOS, and every test runs on Linux. On Windows each release is installed in a new app and a text is edited there; the rest was not tried.
- Dialogs and menus were tried with Radix UI, which shadcn/ui is built on.
- Markdown and MDX were tried with `@mdx-js/rollup`, `@next/mdx` and `next-mdx-remote`.
- Code editors: Cursor, Windsurf, Zed, VS Code, VSCodium, Sublime Text and the JetBrains IDEs. Another works if its command takes `file:line:column`; name it with the [`editor`](configuration.md) option. Editors that run in a terminal do not.

## What it finds

Text in your components, in strings such as a list of features, in the fixed part of a template string, and in Markdown and MDX.

It treats as data, and locks, text from a database, an API, a CMS or a translation file.

In a monorepo it reads the app's own folder. A text written inside a shared package goes to the agent.

## What to expect

- **One person, one machine.** Pending changes are not shared.
- **Notes are not proved.** The page can show that a new text arrived. For a note there is only the agent's word and your eyes.
- **The original of an element is a copy, not a screenshot.** Videos and frames are empty boxes in it, animations stand still, and an element with more than a thousand others inside has none.
- **Versions of an element are as fast as your dev server.** With Vite a flip takes about a twentieth of a second. With Next.js on Turbopack it takes as long as Turbopack needs to notice a changed file, about a seventh of a second where the system tells it in time. See [`LASTWORD_POLL`](configuration.md) for a computer where it does not.
- **A version that changes a component and a style sheet can show a mix of both for a moment in Next.js**, which sends each on its own.
- **A style sheet of its own stays on the page in Next.js with webpack** after the version or the note that brought it is gone, until you load the page again. Next.js does the same when you delete such a file by hand. Your code is as it was. Vite and Turbopack take the sheet out.
- **Everything that reads your files sees the version you look at**, such as a type checker or tests that watch them. It is in your files as if you had saved it.
- **A clip is a few pictures.** Up to sixty frames a second are looked at, and the agent gets at most eight. <kbd>Esc</kbd> ends the recording, so a clip cannot show what <kbd>Esc</kbd> does in your app.
- **Input methods.** Next to a hidden word that still takes up room (`visibility: hidden`), Chrome may drop what an input method for Japanese or Chinese composes.

## See the editor in a driven browser

The editor stays out of browsers that a program drives. To have it there, run this in the page and load it again:

```js
localStorage.setItem('lastword:driven', '1');
```
