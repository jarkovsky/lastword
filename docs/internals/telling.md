# Telling the dev server of a write

Read this before you change `src/hub/devservers.ts`, `src/follow.ts`, `src/webpack.ts`, `src/client/code.ts`, `src/sheets.ts`, what `src/vite.ts` does in `hotUpdate`, or the bridge it serves. Paths are in `packages/lastword`.

## Why

A dev server learns of a changed file from the system's watcher. On a computer that has run for long, or is short of memory, the system tells seconds late, or never. Until then every page gets the old code, also one that is loaded again. The hub knows of a write the moment it is made: it made it, or its own agent said so in the stream of its run. So the hub tells the dev server.

## The writes are numbered

- `DevServers` in `src/hub/devservers.ts` gives each write a number, from 1. A hub that is started again counts from 1 again, under another `run`.
- It is told of a write by whoever makes one: `Texts.write` and `Texts.takeBack` for a text, `Ledger.write` for everything put back or put in, the `Ledger` when it starts for what `recover` undid, and the `Runner` for each call of the agent that changed a file, the moment the call says it is done.
- An agent session of the person's own says that it wrote, and not what. Its report is a write too, without files and marked `look`: the dev server finds the files by looking at those it has read.
- An edit keeps the number of the last write known for it, as `Edit.code`. The numbers are dropped when a hub starts.
- `HubState.code` says how far the dev server is: `written`, `taken`, how long `ago`, and `by` whom. Without `by`, no dev server listens.

## Between the hub and the dev server

Both need the token.

- `GET /dev/events?by=…&run=…&since=…` is a stream. Its first message is `{ hello: CodeState }`. Then one `{ number, files: [{ file, event? }], again?, look? }` for each write. `since` is the last number the dev server heard from the hub named `run`: what it missed while the stream was down is told at once. `followHub` in `src/follow.ts` listens and opens the stream again when it drops.
- A hub that is started again has another `run` and counts from 1. A dev server that knew the one before is told all that the new one wrote so far.
- `POST /dev/took { number, at }` says that whoever asks the dev server from `at` on gets every write up to `number`.
- `POST /api/again { since }`, from a page, has every write after `since` told once more, as one new write marked `again`.

## Vite

- A write is handed to Vite as its own watcher would hand it: `server.watcher.emit('change' | 'add' | 'unlink', path)`. Vite then does all it does for a changed file. This works with `server.watch: null`, where the watcher is an emitter that watches nothing.
- The system's watcher may tell of the same write, before or after. `Changes` in `src/follow.ts` keeps what each file held when its change was last handed on. In `hotUpdate`, a change of a file that holds the same is dropped when the hub told of it or of the one before. Two changes that only the watcher told of are both handed on, as without Last Word.
- A write told `again` is always handed on.
- **All files of a write are one update.** Vite makes an update of each file it hears of. So `hotUpdate` keeps what the files of a write changed, and gives it to Vite with the last of them (`held` in `src/vite.ts`). A swap of versions often changes a component and a style sheet.
- **A style sheet waits for the components it comes or goes with** (`src/sheets.ts`). Vite's page puts a sheet in as soon as it is loaded, and takes it out as soon as it is told to. React draws a changed component some frames later. The second plugin, `lastword:sheets`, has the module of a sheet hand both to the bridge, which does them right before React draws (`__registerBeforePerformReactRefresh`, from React's plugin for Vite), or 60 ms after the update when React draws nothing. Where that function or Vite's own line for it is not there, sheets go in as before. Tests: `versions.test.js` and `versions-around.test.js` in `test/browser` look at every frame of a flip.
- **A style sheet goes with the component that imports it.** Vite takes out what a changed file imports no more, and not what that imported in turn. With React's plugin it does not even do that for a component, whose file imports itself. So `takeSheetsAlong` adds the sheets that nothing else imports to what Vite takes out. That is what makes the page the original again after a version, or a note, that brought a sheet of its own.
- **Vite looks for itself too.** `Loaded` in `src/follow.ts` keeps how each file stood on the disk when Vite read it. When a page is loaded, when the person comes back to a page, and for a write marked `look`, the files that differ are handed on like told ones. That is what brings a file saved in a code editor, or by git, to the page when the system says nothing. It does not cover what a style sheet or a plugin reads by itself, such as an `@import` in CSS.
- **A page is not loaded again for a version that could not find an import.** Vite takes back that a file replaces itself when it cannot resolve an import in it, and loads the page again for the change that puts it right. For a write of the hub, `hotUpdate` gives that back to a file that had it (`replaced`).
- For a file that is gone, `hotUpdate` leaves the file itself out of what is updated. Vite would have the page ask for it again, which fails.
- With `experimental.bundledDev`, Vite's bundler watches the files itself and takes no word. Then the plugin does not listen, and nothing is promised.

## The page knows which write an update is

- Before the update, the page is sent `lastword:told` with `upTo`, the write up to which all have come by with this update, and the update's timestamp, or `none` when no update follows.
- The bridge is a script Vite serves at `@lastword/bridge.js`, so it hears Vite's events, which the editor does not: it is loaded from the hub. It keeps `window.__lastWordCode = { run, has, broken? }` and sends the event `lastword:code` when that changes. The page has a write when the update with its timestamp was applied, and all before it, and when no file in it runs an older code than it was sent: not after an import that failed.
- **Of two updates soon after each other, Vite can have the page run the first one last**, and React then draws the old code until the file changes again. Seen with Vite and React alone. So each component file says which update it was run from (`RAN` in `src/vite.ts`), and when an older one ran after a newer one, the page has the file sent again. That costs an update more than needed at times, which shows nothing.
- `keepUp` has what a page missed told once more, also when nothing waits for it: an update that comes while a page loads is lost otherwise.
- A page that is loaded gets `has` written into it by `transformIndexHtml`: its scripts are asked for after that, so they are no older.
- `Code` in `src/client/code.ts` answers for the editor. `has` is certain. `shows` adds the time a framework needs to draw. `arrived` waits for a write, for a moment at most: the next version is asked for only then. `behind` says that the page may still run older code. The hub moves the places of edits as it writes, so until the page has that write, `Finder` looks for no text by its place. `sure` adds the time after which what is not shown is not there: what a page does show is believed at once, and that it shows nothing new is said only then. `bring` has a write told once more to a page that missed it, and then loads the page again, once, when `mayReload` allows.
- A page can have the code and still show the old words: a framework keeps the state of the app over an update. Before an edit is said not to show, such a page is loaded again, once for each edit, when `mayReload` allows (`Proof.overdue`).
- Where `Code` knows, the editor says nothing of a page that may not have the code. Where it does not know, the times in `proof.ts` and `looks.ts` still hold: under Next.js, for a write the hub did not make, and when no dev server listens.

## Next.js

- **webpack** is told. `toldPlugin` in `src/webpack.ts` wraps each compiler's `watchFileSystem`. A build is started by calling what webpack's watcher would call. Webpack asks the watcher what it knows when the build starts, so the answer is wrapped too: the told file has no time in it, and webpack asks the disk. `took` is said when every compiler that reads the file has built. For a write marked `look`, webpack is handed the files it read that were saved since its last build began. The editor asks for such a write (`POST /api/look`) when it opens and when the person comes back to the page.
- **Turbopack takes no word of a change.** It has its own watcher, in native code, with no way in from the config or the server. It learns of a write from the system, or by looking at the files every `watchOptions.pollIntervalMs`. So `withLastWord` measures at start how soon the system tells (`tellsWithin`, in a process of its own, since the end of a watcher can block for half a minute on such a computer), and when it takes longer than `IN_TIME_MS`, sets `pollIntervalMs` and says so. `LASTWORD_POLL` chooses: `off`, or a number of milliseconds.
- A page under Next.js is not told which write an update is.

## Rules

- **A page loaded again never gets old code** once `took` was said for a write. Nothing may say `took` before that holds.
- **Nothing is handed on twice in a way that is seen.** Change the dedupe only with the test "a write that the hub and the watcher both tell of is handed on once".
- **The dev server is only told of a file that was written.** The hub knows its own writes. Any other file is found by looking at the disk, never guessed.
- Test with the watcher off: `LASTWORD_TEST_WATCH: 'off'` in `test/browser/told.test.js` and `next-told.test.js`.
