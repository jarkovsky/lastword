# Changelog

What you would notice when you update. After an update, restart your dev server.

## Unreleased

### Security

- **The local server answers a page only when your machine serves it**: one opened as `localhost`, or under an address of your machine. Every page of your dev server holds the server's token. Someone who could load one, on your network or through a tunnel, could make a page of their own use it in your browser, and change your code. An app that you open under a name of its own, such as `app.test`, now needs that name in the new `origins` option, unless your dev server's config already allows it: `server.allowedHosts` in Vite, `allowedDevOrigins` in Next.js. Without it the editor does not load, and the browser's console says why.
- A `.lastword/hub.json` with an empty or damaged token no longer gives a local server that answers without one.
- The files handed to the agent with a note are files of your project only. A request that made up the note's place in the code could add any file that your user can read.
- An agent session of your own no longer connects to a local server named by a file in a folder above your project.
- **Claude Code is refused files that may hold secrets**, to read and to write: `.env` files, keys and saved logins, in your project and in your home folder. Until now it could read them, and a page that shows text from elsewhere could have talked it into that. `.env.example` is refused too, since the rules know no exception.
- The agent that makes versions no longer reads files outside your project when your own Claude Code runs in a mode that asks no permission.
- A request with a very long text and no tag could keep the local server busy for hours. It is read at once now.
- More files count as files that may hold secrets, which Last Word never writes and keeps no copy of: `.env-…` and `.env_…`, `.yarnrc.yml`, `.pypirc`, `.htpasswd`, `*.tfvars`, and a file named `credentials`.

## 0.7.0 (2026-12-30)

The first version on npm.

- **Install it with `npm install -D the-last-word`.** If you installed it from a clone, change `lastword/vite` or `lastword/next` in your config to `the-last-word/vite` or `the-last-word/next`. The command is still `lastword`.
- **Vite 6 and 7, and Next.js 15.3 and newer.** It used to ask for Vite 8 and Next.js 16. With Vite 5 your app runs without the editor, and the terminal says why.
- `setup` also changes a Next.js config that uses `module.exports`. Before Last Word is installed it changes nothing, and prints the command for your package manager.
- The notice that Turbopack looks for changes itself is one line, and is shown once.
- **A change is on the page at once.** The dev server is told of each file Last Word or its Claude Code writes, and no longer waits for the system to notice. With Vite, and with Next.js on webpack, this works on a computer that tells of saved files late or never. What the agent changes shows as it is made, before the run ends.
- **Reject hardly ever needs the agent now.** Last Word takes the changes of one note out itself, and leaves those of your other notes, the texts you retyped and what you saved yourself. You can reject notes in any order, and a version you used as well. The page has the old code in a fraction of a second. When Last Word is not certain of the result it writes nothing, the agent does it, and the card says why.
- A note whose change you undid yourself, for example with `git checkout`, no longer goes to the agent when you reject it.
- **Notes sent together are done one after another**, and each is ready to look at as soon as it is done. The agent's card names the one it is on and those that wait. **Stop** gives back all that wait.
- **A note whose agent broke off half way says so.** When Claude Code fails or gives up after it has changed the code, the card names the files, and you can reject the note.
- **A file you save yourself is there too.** When you load the page or come back to it, Last Word looks for files that were saved without Vite hearing of it: in your code editor, by git, or by an agent session of your own.
- A page that missed a change is brought up to date by itself. So is one that ran an older code last, which can happen when a file changes twice within a moment. The card no longer says that the page "may not have the code" when it is known to have it.
- A note's card no longer says that an element looks the same when the change moved it.
- With Next.js on Turbopack, on a computer that tells of saved files late, Turbopack is set to look at the files itself. It says so when the dev server starts. `LASTWORD_POLL=off` turns that off.
- **Versions of an element are the real thing.** Flipping puts each version into your code, and your running page shows it: hover it, click it, resize it. No pictures are taken, and no page has to stay open while versions are made. The agent says all of them in one run and changes no file. **Try it** is gone, since flipping is trying. An agent session of your own makes versions the same way.
- With Vite, a style sheet leaves the page together with the component that imported it. It used to stay until you loaded the page again.
- **Flipping keeps up with the arrow keys**, and with Vite no frame shows half of a version. The same goes for any change of a component together with its style sheet that Last Word or the agent writes at once.
- **Your code is safe under a version.** One version is in your code at a time, in the whole project. What was there is on disk before it goes in, and comes back byte for byte, also after a crash.
- A text you retype, or another note you reject, is written at once while a version is on show. The version steps aside for it. What waits to be sent stays with its element while you flip.
- A version that does not fit your code is asked for once more by itself. Versions work in files with Windows line ends.
- **A version that does not run says so.** Its tab gets a red mark, and the card says what went wrong. Flip on, and the page is right again without loading.
- **A version that changes more than its element says so:** a component that is also used elsewhere, a style rule that applies to other elements on the page, or a list whose other items change with it.
- While a version is in your code, the agent's card says what waits for it.
- A version you flip to while the agent is at work goes in by itself once the agent has finished, as long as the card is open.
- A text you typed back to its old words right after you sent it was lost. It is a change of its own now.
- An editor that you left open is there sooner on the first load after an update. The browser asks for all of its scripts at once.
- **Hold to see original** no longer stays away from a note's card that you closed and opened again while the picture was on its way.
- **Nothing the editor draws is cut off by the edge of the window**, also when you edit a header at the very top. A card that has no room beside its text scrolls inside itself, and does not cover the text.
- **What waits for you to decide is a list to go through.** When you resolve or reject a note, or choose one of its versions or the original, the next one opens, also when it is on another page of your app. The list says how many are left and what you have decided. **Skip** leaves one for the end.

## 0.6.0 (2026-12-26)

### Added

- **Versions of an element.** A note can ask for two to four versions. Compare them in the page, try one in your code, and keep it or the original.
- **Clips.** Record up to ten seconds of your page to show the agent what you mean.
- **Rejecting a note is instant** when Last Word is certain of what was changed. It puts the code back itself, without the agent.
- **More texts are written at once.** Last Word follows your code from the element to the string, through lists, objects and props.
- When a retyped text goes to the agent, its card says why.
- Hold **Hold to see original**, or <kbd>O</kbd>, to see how a text or an element was.
- A text that has landed keeps a small dot, so you can tell which texts you edited.
- The agent's card can be dragged to a corner or to the middle.
- The editor follows your page's light or dark tone.
- `LASTWORD_*` environment variables now win over the options in your config.
- Next.js: every root layout under `app/` gets the editor, in a route group or as `.js` too. Files ending in `.js` can be edited.

### Changed

- `lastword/vite` has only its default export, and `lastword/next` only `withLastWord`. The entry `lastword/loader` is gone.
- On Vite, the plugin now stays out of Vitest and Storybook.
- Only your user can read `.lastword/`.
- Copies of changed files are kept up to 32 MB. The oldest go first.
- Your app loads faster with the editor in it. A page loads little more than the round button at first, and your browser keeps the editor's scripts until you update.
- The editor rests while nothing on the page moves, so an open editor hardly keeps your computer busy.

### Fixed

- A retyped text goes to the agent when a JSON file or a file that could not be read may hold it as well.
- Source files are replaced whole, so a crash leaves no half-written file.
- Next.js: your own Turbopack rules for `.tsx` and `.jsx` files are kept.
- `setup` picks the right config when a Next.js app also has a Vite config, and adds to an `.mcp.json` that lists no server yet.
- Labels for screen readers are kept when the text beside them is retyped.
- What you are writing is not lost when the page reloads or an element is replaced.
- Dev servers that start at the same moment share one local server.
- <kbd>⌘</kbd><kbd>Enter</kbd> (<kbd>Ctrl</kbd><kbd>Enter</kbd>) also sends right after you close a card.
- The card of a version you kept says that it is done. It used to say "Checking the page" for good.
- On Linux, words stay selected when you drag on over the data beside them.

### Security

- The token never appears in an address.
- No copy is kept of a file that may hold secrets, such as `.env`.

## 0.5.0 (2026-12-14)

- A note is a conversation. Answer it, resolve it, or reject it to have the code put back.

## 0.4.0 (2026-12-14)

- See how an element looked before the agent changed it.
- Fixed a React warning about `data-lw` on fragments.

## 0.3.2 (2026-12-14)

- A text that a shared package of your monorepo also holds goes to the agent, and is no longer written into your app.

## 0.3.1 (2026-12-13)

- Next.js: the plugin stays out of Storybook.

## 0.3.0 (2026-12-13)

- Last Word installs two packages, where it used to install about sixty.

## 0.2.2 (2026-12-13)

- Accepts older releases of its parser. Needs Node.js 22.18, or 24.11 and newer.

## 0.2.1 (2026-12-13)

- The editor stays out of browsers that a program drives, such as end-to-end tests.

## 0.2.0 (2026-12-13)

- The tools can be dragged.
- One button picks the model and the effort.

## 0.1.0 (2026-12-13)

- Retype a text or pin a note, and send the changes from the page.
- A text whose place is certain is written into the code at once. Claude Code does the rest.
- Works with Vite and the Next.js App Router.
