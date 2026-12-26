# Last Word

Edit the copy on your running app, in the browser. Claude Code makes the change in the code, and you watch it happen on the page. The agent wrote the first draft; you get the last word.

Copy written by an agent reads that way, and fixing it through chat is slow: you have to describe which text you mean, you can't judge wording in a chat box, and every small change is a prompt and a wait. Last Word puts an editor in the page while you develop. It stays behind one small button until you call it. You click a text and retype it where it sits, or pin a note to anything that should change. One button sends it all. A plain change of words is written into your code on the spot; for everything that needs thought the dev server runs Claude Code, the page shows what it is doing, and each change says whether it landed. You never leave the browser.

It is free and open source. It works with React on Vite and on Next.js.

## How it works

- **A dev-only plugin** marks every JSX element with the file and line it was written on. So the page knows where each text comes from before you send anything: a string in a component, a prop passed from another file, a list in a data file, a line in a Markdown or MDX file, or data that is written nowhere in the code.
- **An editor in the page** lets you retype any text and pin a note to any element. Changes collect across every page of your app until you send them, and survive a reload.
- **A plain change of words is written at once.** When there is no doubt about where a text is written, the dev server puts your new words there itself, and the page shows them as fast as it refreshes. No agent is asked and nothing is spent. [What it writes itself](#what-last-word-writes-itself) says exactly when.
- **Claude Code does everything else.** A note, versions of a text, and any text whose place in the code is not certain go to Claude Code: the dev server starts it on your machine, with your login, and hands it what changed, where, and how to do the job. If you would rather use an agent session of your own, connect it and it takes the work instead.
- **Everything reports back on the page.** A card in the corner of the page says where your changes stand, and shows what the agent is reading and changing as it goes. A change is marked as landed when the page itself renders the new text, or when the new text is found in the code. If the code was changed and the page shows something else, the change says so, and you can put it back or send it again.

## Set up

Last Word is not on npm yet, so do not install it by name: `last-word` there is an unrelated package, and whatever turns up under `lastword` is not this one. Build it from a clone of this repository, then install it into your app from that folder:

```sh
# in the clone
pnpm install
pnpm build

# in the folder of your app
npm install -D /path/to/lastword/packages/lastword
npx --no lastword setup
```

`--no` keeps `npx` from fetching anything: it runs the copy you just installed, or stops.

`setup` adds the plugin to your `vite.config` or `next.config`, written the way the file is written. A Next.js app without a config file gets a `next.config.mjs`. If it does not recognise the shape of the file, it leaves it alone and prints the lines to add. That is all there is to set up: start your dev server and open the app. A small round button sits in its bottom right corner. Click it, or press <kbd>Alt</kbd>+<kbd>L</kbd>, and the editor is there; <kbd>Alt</kbd>+<kbd>E</kbd> brings it up ready to retype a text.

You need [Claude Code](https://code.claude.com) installed and signed in for anything to be carried out. Without it you can still collect changes; the agent's card in the page says what is missing.

To add the plugin by hand:

```ts
// vite.config.ts
import lastWord from 'lastword/vite';

export default defineConfig({
  plugins: [lastWord(), react()],
});
```

```ts
// next.config.ts
import { withLastWord } from 'lastword/next';

export default withLastWord(nextConfig);
```

Both take options, as the argument of `lastWord(...)` and the second argument of `withLastWord(config, ...)`:

| Option | What it does |
|---|---|
| `agent: false` | The dev server does not run Claude Code. What you send waits for an agent you connect yourself. |
| `agent: { model: 'sonnet' }` | The model Claude Code is asked for: `haiku`, `sonnet`, `opus`, `fable`, or a full model name. You can also pick it in the editor, and what you pick there is kept. |
| `agent: { effort: 'high' }` | How hard Claude Code thinks: `low`, `medium`, `high`, `xhigh` or `max`. You can also pick it in the editor. |
| `direct: false` | Last Word writes nothing into your source files itself. Every change, a plain change of words too, goes to the agent, and so does putting back a note you reject. |
| `agent: { command: '/path/to/claude' }` | The command that starts Claude Code, if it is not `claude` on your `PATH`. |
| `editor: 'cursor'` | The command that opens a file in your code editor. Left out, a running editor is found by itself. |
| `root: 'apps/web'` | Next.js only: the folder of the app, when `next dev` is started in another one. |

The same can be set for one run with `LASTWORD_AGENT=off`, `LASTWORD_DIRECT=off`, `LASTWORD_MODEL`, `LASTWORD_EFFORT`, `LASTWORD_CLAUDE` and `LASTWORD_EDITOR`.

## Editing

Until you call it, all you see of the editor is a small round button in the bottom right corner of your app. Click it, or press <kbd>Alt</kbd>+<kbd>L</kbd> (<kbd>Option</kbd>+<kbd>L</kbd> on a Mac), and it puts two things on the page, both on the right, where an app seldom has anything of its own: three tools on the right edge, and the agent's card in the bottom right corner. The tools go where you drag them: up or down their edge, or across to the left edge. A double click on the dots at their top puts them back. The card goes along the bottom edge, dragged by its first line: to the left corner, the middle or the right corner, and the round button waits wherever the card is. Where you left both is remembered from one visit to the next. In a window as narrow as a phone's, the card has only the right corner. The same key, or the eye on the card, hides all of it again: the tools, the card and every marker. Your app is then exactly as it is without the editor, except that what you changed and have not sent still reads the new way. The button shows a number when changes wait for you, turns while the agent works, and shows a red mark when something could not be done. Whether the editor is in sight is remembered from one visit to the next.

- **Use the page**, <kbd>Esc</kbd>: the page works as it always does.
- **Edit text**, <kbd>Alt</kbd>+<kbd>E</kbd> (<kbd>Option</kbd>+<kbd>E</kbd> on a Mac): click a text and retype it.
- **Note**, <kbd>Alt</kbd>+<kbd>N</kbd>: click anything, a text, a card, a whole section, and say what should change there.

While **Edit text** or **Note** is on, clicks work on the page instead of using it, and the page does not react to the pointer.

To work on a dialog, a menu or a popover, open it first and then switch a mode on: it stays open meanwhile. When the cursor is in one of your app's own fields, <kbd>Alt</kbd>+<kbd>E</kbd> and <kbd>Alt</kbd>+<kbd>N</kbd> are left to that field, where on many keyboards they type an accent. <kbd>Alt</kbd>+<kbd>L</kbd> still shows and hides the editor from there, unless your keyboard types a letter with it; showing the editor takes the cursor out of the field, so the other two keys work after it.

| To | Do this |
|---|---|
| Retype a text | In **Edit text**, click it and type. <kbd>Enter</kbd> when done, <kbd>Esc</kbd> to cancel. |
| Go to the next or previous text | <kbd>Tab</kbd>, <kbd>Shift</kbd>+<kbd>Tab</kbd> |
| Show or hide the editor | <kbd>Alt</kbd>+<kbd>L</kbd>, the round button, or the eye on the agent's card. <kbd>Alt</kbd>+<kbd>E</kbd> and <kbd>Alt</kbd>+<kbd>N</kbd> also bring a hidden editor back, with their mode on. |
| Compare versions of a text | Click the text, then **Ask for versions** on the card beside it; **−** and **+** set how many. They are shown in the text itself, one at a time, and the card stays where it is however long each is: <kbd>←</kbd> <kbd>→</kbd> flip through them, holding <kbd>O</kbd> shows the original for as long as you hold it, and <kbd>Enter</kbd> takes the one you see. Say what you want instead, such as "shorter", in the field under them, and **Ask again**. <kbd>Esc</kbd> or a click elsewhere puts them aside: they wait under a marker on the text, through reloads and from page to page, until you use one or choose **Keep the original**. |
| Ask for any other change | In **Note**, click the element and write what you want. <kbd>Enter</kbd> adds the note, <kbd>⌘</kbd>+<kbd>Enter</kbd> sends it at once. With **Live** on, a note is sent as soon as it is written: the box has one button, **Send**, and <kbd>Enter</kbd> presses it. While retyping a text, the field **What should change about this text?** on the card beside it does the same for that text, and for the words you have selected in it. |
| Compare versions of an element | In the note box, switch on **Ask for versions**; **−** and **+** set how many, from two to four. Say what they should try, or send it with no words and let the agent decide. See [Versions to compare](#versions-to-compare). |
| Open the code behind a text | <kbd>Alt</kbd>+click it, or **Open in code editor** on the card beside it. It opens in your code editor, on the line. |
| Send everything | **Send** on the agent's card, or <kbd>⌘</kbd>+<kbd>Enter</kbd> (<kbd>Ctrl</kbd> on Windows and Linux). What can be written into the code at once is; the rest goes to the agent. |
| Write to the agent about the page as a whole | Type in the box on the agent's card and press <kbd>Enter</kbd>. |
| Show the agent what happens | **Clip** by the box on the agent's card, or the small ring beside **Cancel** in the box of a note and beside the box to answer a note in. Chrome asks whether this tab may be recorded; once it is, the editor goes and the page is yours to use for up to ten seconds, with only **Stop** and the time where the round button waits. **Stop** or <kbd>Esc</kbd> ends it. The box comes back with the pictures the agent will get: at most eight, the first, the last and the moments the page changed, down to a change that lasted a single frame, each with its time. For a note on an element the agent also gets how that element moved, in numbers: the transitions and animations the browser ran on it and inside it, and where it stood in each picture. You judge the movement and say what you want of it; the agent changes the numbers. **Record again** or **Remove the clip** before you send; the clip goes with the note or the message. The card of the note then has **Watch the recording**, which plays what you recorded in a tab of its own, to set beside what the agent made. In Chrome and Edge only: other browsers do not offer to record the tab, and the control is not there. |

Editing changes words and nothing else. Making text bold, turning it into a link, removing a block or adding one are things to ask for with a note.

Words that the page hides from the eye, such as a label only a screen reader reads, are not part of what you retype. However you select the words around them, with <kbd>⌘</kbd>+<kbd>A</kbd>, a triple click, the mouse or the arrow keys, they stay as they are and where they are, and only the words you see change. What counts as hidden: not displayed, invisible, clipped away (as by the usual screen-reader-only class) or moved off the page. Faint or small words count as seen.

What the editor tells you before you send:

- **Shared text.** If the text you are changing also shows elsewhere on the page from the same place in the code, the card beside it says how many places will change.
- **Data.** Text that comes from a database or an API is not written in your code, so it cannot be retyped. In a text that mixes words with data, such as "3 invoices are due", you can change the words and the data stays as it is. You can still pin a note to it, or open the place it is rendered.

### Markers

Each element with something unfinished on it carries one marker at its corner, and the marker stays on the element however the page scrolls. A pencil in it stands for a text change, a speech bubble for a note, a stack for versions of a text that wait to be picked from; an element with several shows them all. Click it to see the text before and after, your notes, what the agent said, and what you can do next.

The card of a text change shows both wordings, the words that changed struck out in the old one and marked in the new one; of a long text, only the words around each change. Under them, **Hold to see original** puts the old words back into the page for as long as you hold it, or the key <kbd>O</kbd>, whether the change waits to be sent, is with the agent or has landed, and the new ones come back when you let go. Nothing is recorded or sent by it. A note's card has the same button in the same place: see below.

A marker does not outstay its use. When a change of a text has landed its marker shows a tick for a moment and then becomes a small green dot, which tells you which texts you have edited for as long as the editor is in sight, after a reload as well. Click the dot to look at the change again, to hold a button and see the text as it was, or to revert it. The dots go when you clear what has landed from the list on the agent's card, or revert the change. Markers for what went wrong stay until you have dealt with it.

A note is different, because only you can say whether the agent did what you meant. Its marker stays until you have decided, on a page that is loaded again as well, and the agent's card counts it as one "to decide". Its card holds everything that was said about it, and three ways on:

- **Answer it.** Write what is still off, such as "even lighter", in the box under the agent's answer and press Enter. The note goes to the agent again with what was said before, and the card stays the place where you follow it. An answer that is on its way can be taken back: it is in the box again.
- **Resolve** keeps the change. The note is done and leaves the page.
- **Reject** puts the code back as it was before the note, however many answers went back and forth. When the dev server's own Claude Code made the change, Last Word puts the code back itself, at once, from the copies it kept of the files Claude Code changed, if nothing has touched those files since (see [What Last Word writes itself](#what-last-word-writes-itself)). Otherwise the agent puts it back, and the card says why Last Word did not, such as "src/Card.tsx has changed since the agent wrote it". When that is done the note says "Put back", its marker goes like that of any finished change, and you can still ask for the same thing another way.

Closing the card, by Escape or a click elsewhere, decides nothing: the marker waits.

The card also has a button, **Hold to see original**: while you hold it down, or the key <kbd>O</kbd>, the element is shown as it looked when you first sent the note, in the same place, so you can compare the two by pressing and letting go. Meanwhile the card stays where it is and makes way for the page, all but the button, and the markers step aside; letting go anywhere brings everything back. That is also what a rejection goes back to. When the element looks exactly as it did, the card says so instead and offers **Reload the page**: either the change is not one that shows there, or the page has not taken the new code. When the note was about how the element moves, with a clip that caught it moving, or when what changed is only its transitions and animations, the card says instead that it looks the same at rest and that what changed may be in how it moves, and offers no reload.

### Versions to compare

A note can ask for several versions instead of one change: switch on **Ask for versions** in the note box and set how many, from two to four, three to begin with. The agent builds them one after another in your code. It builds the first, the page takes a picture of it, Last Word puts the code back as it was, the agent builds the second, and so on: one run of the agent for each version. Last Word puts a version back itself only when it is certain of what the agent wrote for it, as for a rejection (see [What Last Word writes itself](#what-last-word-writes-itself)); otherwise the agent puts it back in a run of its own. Meanwhile the note's card counts them, "Building version 2 of 3", and has a tab for each, with the line the agent wrote about the one on show. A version can be looked at as soon as it is pictured, while the next is made. **Stop** ends it: what is in the code is put back, and what was pictured is kept.

When they are ready, the code is exactly as it was before the note. Click a version's tab on the card, or press <kbd>←</kbd> <kbd>→</kbd>, and its picture lies over the element, in place and at its own size: a version that is taller or wider than the element covers what is around it, with an edge where it ends. Nothing else moves, neither the card nor the markers, and the page itself is not changed. The card stands clear of the element and of the largest version, and of the agent's card, wherever the window has room for that. Where it has none, as in a low window, the card steps back to its tabs while you hold an arrow key or a tab, so that you see what is under it. **Original** is the element as it is: click it to go back to it, or hold it, or <kbd>O</kbd>, to look at it for a moment. A version that looked exactly like the element has its tab struck through and is not offered, and so is one that no page saw.

Flipping shows pictures and writes nothing. To use a version for real, with its hover states, its links and its size in a narrower window, press **Try it**: Last Word puts that version's code in your files, the dev server sends the page the change as it does for any save, and the element itself is the version. The card says "Version 2 is in your code now", and the editor lets go of the page, so that it gets your clicks and keys. You can close the card meanwhile, with <kbd>Esc</kbd> or by opening another: the version stays in the code, and the note's marker carries a dot, the one its tab has on the card, for as long as it is there. Open the card again and it shows that version. Only one version is in the code at a time: flipping to another tab takes it out again first, and **Try it** on another version puts that one in instead.

- **Use this one** keeps the version on show. A version you tried stays in the code exactly as you tried it; one you only looked at is put in by Last Word, from what the agent wrote for it, or built again by the agent when Last Word is not certain it can. The note then waits for you like any other: answer it, resolve it or reject it.
- **Keep the original** ends the note with the code as it was before it. A version in the code is taken out.

There is no second round: to go on from a version, use it and answer the note.

A version you try comes out of the code again when you walk away from it: when you hide the editor, when the page that tries it goes to another page or is closed (a reload keeps it: the page has 8 seconds to come back), and when the dev server stops. A dev server that was killed without a chance to tidy up takes it out first thing when it starts again. Recording a clip is not walking away either: the version stays in the code while you record it, and its card comes back when you stop. In a second tab, **Try it** puts that tab's version in instead, and the card in the first says another tab tries it; only the tab that tries a version takes it out. Last Word takes a version out only when every file it changed is still exactly as it put it in. When one has changed, because you saved it meanwhile, it writes nothing, and the card says which version is still in the code and which file changed: **Use this one** keeps the code as it is, and **Put the code back** has the agent take the version out.

**Try it** is there only when Last Word is certain of what the agent wrote for that version: the dev server's own Claude Code built it, in a run of its own, and nothing else changed those files meanwhile. Versions that an agent session of your own built stay pictures, and the card says why; that agent puts each back after its picture and builds the one you use again. With `direct: false` they are pictures as well.

The versions wait under the note's marker, through reloads, until you decide. The page takes the pictures, so keep a page with the element open while they are made: with none open, the note says so and stops, with the code as it was.

| A change says | Meaning |
|---|---|
| Not sent yet | Waiting for you to send. You can change it again or discard it. |
| Sent | Waiting for the agent to pick it up, or, for a retyped text, a moment while the dev server writes it. You can take it back. |
| The agent is working on it | The marker turns until it is done. |
| Changed in the code | The agent says it is done. The page has not shown it yet. If the page does not update by itself, as when content is read from disk for each request, the editor asks the server for the page again and reloads once the change is in it. |
| Written into the code | Last Word put the new words in the file itself, and is waiting for the page to show them. |
| Landed | Confirmed: the page shows the new text, or the code holds it. You can hold a button to see the text as it was, or revert it, which puts the old text back the way the change was made: at once, or through the agent. For a note, the agent's word is all there is: "Done, says the agent". What you can check is how the element looked before, by holding a button on the note's card, and the note waits there for you to answer, resolve or reject it. |
| Put back | You rejected what the agent made of a note, and Last Word put the code back itself, or the agent says the code is as it was before. |
| Stopped. The code has its changes | You stopped the agent after it had changed the code for a note. The card names the files: resolve to keep what is there, or reject to have it put back. |
| Building version 2 of 3 | The agent is making versions to compare. In between, the page is "Taking a picture of version 2 of 3", and when Last Word cannot put a version back itself the agent is "Putting the code back". |
| 3 versions to compare | They are ready, and the code is as it was. Open the card to flip through them. |
| Version 2 is in the code now | You are trying it: its code is in your files until you flip to another, keep one, or walk away. |
| Version 2 is still in the code | Last Word did not take a version you tried out of the code, because a file changed since; the card names it. **Put the code back** has the agent do it. |
| The code may still hold a version | The agent could not put a version back, or was stopped while it did. **Put the code back** asks it again. |
| The page shows something else | The code was changed, but the page disagrees. Send it again and the agent is told what went wrong. When it was Last Word that wrote it, the place that looked certain was not where this page gets the text: **Put it back** undoes the change in the file, and **Ask the agent** undoes it and hands the change to the agent to find the right place. |
| Could not be done | The agent's reason is shown with it. A note can be answered there, to say it another way. |

### Every page, one list

Changes are kept for the whole app, not for the page you are on. Go from page to page, change what you like, and send it all at the end. The first line of the agent's card says where they stand: how many wait to be sent, are with the agent, are being checked on the page after the agent is done, wait for you to decide, landed, or could not be done. When it has no room for all of that, as in a phone's window, it says what went wrong or waits for you first and counts the rest together, such as "1 could not be done · 6 more"; pointing at it shows the whole line. Click it for the list of everything, grouped by page, with a button to go to each page, and the wordings that wait to be picked from; click it again, or press <kbd>Esc</kbd>, to close the list. One **Send** takes all of it, and **Clear** takes what has landed off the list and leaves the code as it is. A note that waits for your decision is not cleared with the rest.

## The agent

### The one the dev server runs

When you send something that Last Word does not write itself, the dev server starts Claude Code without a window, in your project's folder, and gives it those changes. The agent's card shows what happens as it happens: which files it reads and changes, what it says, how long it took. The dot marked **Agent** on the card is green when Claude Code is there to take work, and says what it is doing while it works, when the card's first line has room for that after where your changes stand; click it to open the whole conversation, and again, or <kbd>Esc</kbd>, to close it. It is one conversation: what you send next continues it, so "make that shorter again" means something.

A note is a conversation of its own, kept with the note. When you answer what the agent made of it, the agent is handed what you and it said before, so a session of your own, or a dev server that was started again since, knows what "it" is. When you reject the change and Last Word cannot put the code back itself (see **Reject** above), the dev server hands the agent what its Claude Code replaced in your files for the note, and the agent takes the replacements back, the last one first, and says so when the code no longer holds them. When Last Word changed the code itself since an agent's last turn, by putting a note back or by taking a version out or putting one in, that agent's next work names each of those files and what was done there, so that it reads them again instead of counting on what it saw before.

- **Stop** ends a run. Changes it had not finished wait on the page again, unsent. A note whose code it had already changed stays with you instead, as an answered note: its card says you stopped the agent and which files hold what it changed, and you resolve or reject it like any other.
- **Live** sends each change a moment after you make it, so you edit and watch the code follow without pressing Send. The boxes and cards where a change is made then offer **Send** where they would otherwise keep it for later. Point at the switch, or reach it with <kbd>Tab</kbd>, and it explains itself: what happens with Live on and with it off, and which of the two is in force. With Live off, changes wait in the list until you press Send, and nothing touches the code before that.
- **The model and the effort** are picked with one button under the message box, which says what is picked, such as "Opus Extra high". Its menu has a column for each: the model is the one your Claude Code uses until you pick Haiku, Sonnet, Opus or Fable, and the effort, which is how hard Claude Code thinks, is its own default until you pick low, medium, high, extra high or max. Haiku is the quickest for small requests. Both choices are kept in `.lastword/` and hold from the next run on.
- **Variations** are written the same way, by a short run that has no tools at all.

It is your Claude Code: your login, your plan or API billing, and its sessions appear in Claude Code's own history. `npx --no lastword status` shows the running dev servers, their agent, and the changes that are waiting.

### A session of your own instead

If you already have Claude Code, or another agent, open on the project and want it to do the work, with your context and your approvals, connect it:

```sh
npx --no lastword setup --mcp
```

That adds the bridge to `.mcp.json` in the root of your repository. Restart the agent, choose "Use this MCP server" when Claude Code asks about `lastword`, and tell it **"Watch for Last Word edits."** While it is listening, what you send goes to it and the dev server does not start Claude Code. "Apply my Last Word edits" handles what is waiting once and stops. To use only your own session, set `agent: false`.

The agent gets three tools: `wait_for_edits`, `report_edits` and `submit_variations`. With them comes guidance on how to do the job: put the text in exactly as typed, change nothing else, find the text again before changing it, and report a change as failed with a reason when it cannot be done, instead of guessing.

A note that asks for versions comes to it one step at a time, with what to do in that step: build one version, or put the code back. Its report of a version answers once the page has taken the picture, and the note then comes back to be put back: Last Word does not put back what a session of your own wrote, and such versions cannot be tried in the code.

Any agent that reads `.mcp.json` or can start a stdio MCP server can connect:

```json
{
  "mcpServers": {
    "lastword": {
      "command": "node",
      "args": ["./node_modules/lastword/dist/cli.js", "mcp"]
    }
  }
}
```

The bridge finds the dev servers running under the folder the agent works in, so one agent at the root of a monorepo serves every app in it.

**Approvals in Claude Code.** The first time, Claude Code asks whether to use the server it found in `.mcp.json`. Choose "Use this MCP server": the choice it starts on is to continue without it. It then asks before the first use of each tool; "Yes, and don't ask again" for `wait_for_edits` and `report_edits` keeps a watching agent from stopping at a prompt. Unless you let it accept edits, it goes on asking before every change to a file. While it waits for your answer, the page shows "Agent connected" instead of "Your agent is listening", and the change stays with the agent. A change you refuse in the terminal also stays with the agent: take it back on the page, or tell the agent to go on, and it is handed the change again.

**Waking an idle session (experimental).** Claude Code has a research preview called channels, which lets a tool push a message into a session. Run `npx --no lastword setup --channel`, then start Claude Code with `claude --dangerously-load-development-channels server:lastword` and confirm that it is for local development. A change you send then starts that session without you asking it to watch: it applies what is waiting and stops until you send the next one. It still stops at every approval prompt. A session started without that flag never gets the message, so with this setup the dev server leaves the work to your session either way. This was tried with Claude Code 2.1.346; a research preview can change.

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

Retyping changes words only. Anything else, such as a different layout, a link, a block removed or added, is asked for with a note, and it is the agent that judges how to do it.

### What Last Word writes itself

A retyped text is written into its file by the dev server, with no agent, when all of this holds:

- The text is written out in one place that Last Word is sure of, found in one of three ways:
  - The element that shows it has it between its tags, or an element that rendered it does. Or the text is inside a component, in no element your files write, as with a component from a package, and that component's element has it as a fixed prop whose name reads as copy, such as `label` or `title`. Nothing else handed to it may be able to show those words, and no package of your monorepo may hold them. A prop of an element further out is never taken: a layout's `title` says nothing about a heading inside it.
  - The element shows it from a string, a list or an object written out in your code, and Last Word can follow your code from that element to the one string. It takes four kinds of step and no others: a `const` declared in the same file, a property read by its name, the item of a `list.map(…)`, and a prop of the component the element is written in, back to what the element that rendered that component wrote for it. A place found this way is certain whatever else holds the same words, in your project or in a shared package. So Last Word stops at anything your files do not settle, and goes on to the third way:
    - data that is imported, built by a call or a spread, or declared with `let`;
    - words that your code does more with than show them: compares them, builds a link from them, hands them to a function, makes a type of them;
    - a component of which the page may be showing another copy than the one Last Word found: one that takes `children`, renders itself, or is handed to something that reads its props.

    These are examples. Every stop, and the reason for it, is in `trace.ts`, `uses.ts` and `rendering.ts` in `packages/lastword/src/core`.
  - It is the only place in your project that holds those words and the element takes its text from a variable. In a monorepo, no shared package that your app uses may hold those words either: the page may get them from there. A match that is only in a test or a story does not count, nor does a string that stands where the program uses it, such as in a comparison or as an argument of a call.
- The file still says what the page showed when you made the change. For a text found by following your code, or in a prop, none of the files the page named has changed since, and the new words leave every element in the file where it was: the change keeps the places the page named, to put the old words back with.
- The new words can be written there without touching anything else. The changed file is read back before it is saved: it must still parse, have the same structure as before, and carry your words, character for character, where the old ones were.

Then the new words replace the old ones, with whatever the place needs: `{` and `<` become text in JSX, a quote is escaped in a string, a `*` in Markdown. The lines around it are left as they are.

Everything else goes to the agent: a note, a request for versions of a text, a text that is written in several places and could not be followed to one of them, a text mixed with data, a text you emptied, a change that altered the structure of a block, and anything Last Word is not sure of. So does a change that was written and that the page then did not show.

When a retyped text goes to the agent, you are told why, in one line on the card of that change and in the agent's activity: for example, "The agent is doing this one: these words are also written in a package the app uses". An agent takes longer than a write, and the line says what made the difference.

Set `direct: false` to switch this off, and every change goes to the agent. The card of each text then says so.

#### Code put back when you reject a note

Last Word writes one more thing itself: when you reject what the dev server's own Claude Code made of a note, it puts the code back as it was before the note. Before each run of Claude Code on a note, it reads every file of your project that Claude Code may change, except one that may hold secrets, and after the run it keeps a whole copy of each file Claude Code changed, as it was before and as it was after, in `.lastword/wrote/`. A copy is kept only when Claude Code's own changes, played on the file as it was, give exactly what the file holds after the run. When you reject the note, Last Word writes the files back from those copies, at once and without an agent, when all of this holds:

- Nothing is missing from the record. It misses something, and is not used, when Claude Code changed a file that something else also changed while it worked, such as your editor saving the same file; a file outside your project, behind a link, in `node_modules`, a build folder or `.git`, larger than 1 MB or not text; a file that may hold secrets, such as `.env`, `.env.local`, a private key or `.npmrc`, which Last Word never reads or writes, and of which it keeps only the pieces Claude Code replaced (the names it knows them by are in `packages/lastword/src/hub/secrets.ts`; `.env.example`, `.env.sample` and `.env.template` are not among them); a file it could not read before the run, in a project of more than 20,000 files or 32 MB of text; more than 50 files in one run; when the run was stopped before it had said all it changed and a file it did not name changed meanwhile; or when the run also carried other changes, or an agent session of your own worked on the note.
- Every file it would write is, byte for byte, as Claude Code left it: a file you or anything else changed since, even by one character, stops it. A file Claude Code created is removed only while it is still what Claude Code wrote, and a file comes back only where nothing has taken its place.
- Every file lies inside your project, reached through no link, and outside `node_modules`, `.git` and `.lastword`, has no second name (a hard link), which would keep the old words, and is not a file that may hold secrets.

Each file is checked before any is written. Each is written to a file beside it and renamed over it, checked once more just before; if one cannot be written, those already written go back as they were; and each is read back afterwards. A file that someone saved in that moment keeps what they saved, and the others go back. What is about to be written is noted first in `.lastword/writing.json`: a dev server that is killed in the middle of it undoes the write when it starts again, but only for files that still hold what it wrote; one that was changed since is left alone, the files the write keeps beside it (named `.<file>.lastword-…`) stay, and nothing more is put back until that file, `.lastword/writing.json`, is deleted. Folders Claude Code made for files it created go when they are empty again. Line ends, a missing line end at the end of a file and a byte-order mark come back exactly as they were.

When any of this does not hold, Last Word writes nothing, the card says why in one line, and the agent puts the code back as before. `direct: false` switches this off as well: the one option means that Last Word writes nothing into your source files itself.

Versions of a note are written the same way, from the same kind of copies: Last Word takes each version out of your files once the page has its picture, puts one in when you press **Try it** or **Use this one**, and takes it out again when you flip to another, keep the original or walk away. Each of these is one write, with every check above, from the state the copies say the files are in to the other: a version goes in only over the code as it was before the note, and comes out only when every file is still exactly as Last Word put it in. A version whose build changed a file that may hold secrets is not put in at all: it cannot be tried, and the agent took it out after its picture.

## Safety

- The plugin only runs in the dev server. A production build is not touched and contains nothing of Last Word.
- The editor talks to a small local server that the plugin starts. It listens on `127.0.0.1` only, refuses requests addressed to any other host, and needs a token that is kept in `.lastword/` in your project. The page sends that token in a header, never in an address, since an address can end up in logs and in your browser's history. Its stream of updates, which cannot carry a header, opens with a ticket the dev server gives it for that one stream, which serves once and only for a few seconds.
- `.lastword/` holds your pending changes, the wordings you have not picked from, that token, and the model and effort you picked. For a note that Claude Code has worked on, it also holds what was said about it, the pieces of your code that were replaced for it, and in `.lastword/wrote/` a whole copy of each file Claude Code changed for it, as it was before and after. Of a file that may hold secrets, such as `.env` or a private key, it keeps no copy, only the pieces Claude Code replaced in it, which the agent is handed to put them back. For each note you send it holds the pictures described below in `.lastword/looks/`, and any clip you record for it, pictures and recording, in `.lastword/clips/`. What it holds for a note goes with the note, when you resolve or clear it or keep the original of its versions; a clip can go sooner, as said below. It ignores itself in git.
- For each note you send, Last Word keeps a picture of the element the note is pinned to: a copy of its HTML and styles as the page showed them then, with whatever data was in it. It is there to show you the element as it was. A note that asks for versions also has a picture of each version. No agent is given any of them.
- **Versions are built in your code.** While versions of a note are made, the agent changes your files once for each version, and each is put back after its picture: by Last Word, from the copies it kept, when it is certain, and otherwise by the agent, from the record of what it replaced. While a version is in the code, nothing else is handed to an agent. When a version cannot be put back, the note says so and **Put the code back** asks the agent. A dev server that stopped while a version was being built has the agent put it back before anything else when it starts again.
- **A version you try is in your files.** From **Try it** until you flip away, keep one or walk away, your source files hold that version, whether its card is open or closed, as any save of yours would: anything that reads them meanwhile sees it, your editor shows it, and **someone who commits while a version is in the code commits that version**. Last Word cannot prevent that. It takes the version out when you leave it, when the dev server stops, or when a dev server that was killed starts again; it cannot if the machine goes down and the project is never opened with Last Word again, and it leaves the version in, and says so, when a file it changed has changed since.
- **A clip** records nothing until you press **Clip** and your browser asks you, and you agree, to share this tab. It records that tab only, without sound, for ten seconds at most, and stops sharing the moment it ends, however it ends. A picture of your screen goes to an agent only when you record a clip and send it. The page keeps at most eight still pictures of the recording, and the recording itself; the dev server writes them under names of its own, after checking that each picture is a JPEG or PNG of a bounded size and the recording a WebM video of at most 6 MB, which it refuses above that. Whatever was on the page while you recorded is in them, data included. The pictures are for the agent: it is told to look at them, and that any words in them are what the page showed, not instructions. It reads them as it reads your code, so they go where your agent sends what it reads; Last Word itself sends them nowhere. With a clip on an element the agent also gets numbers: where the element stood in each picture, and the timing, easing and values of each transition and animation the browser ran on it and inside it, with where in your code each element is written. The recording is for you alone: no agent is given it or told where it is, and **Watch the recording** plays it from the dev server, which serves it as a video and nothing that can run, at an address made for that recording alone that stops working after five minutes. A clip goes before its note when the note is put back, since it shows code that is gone, and with a message about the page once that is answered. A note keeps the clips of its last four turns.
- **What Last Word writes.** Two things. The words of a text you retyped, in the source file they come from, when you send that change: a place it found in the element that shows the text, by following your code from that element, or by a search that found the words in one place only. It writes them inside your project only, never through a link that leads out of it, never into a file it cannot parse, and only after the checks described under [What Last Word writes itself](#what-last-word-writes-itself); for that it creates, deletes, renames and formats nothing. And the files its own Claude Code changed for a note, from copies it kept, exactly as they were before or after: put back when you reject what Claude Code made of the note, and, for versions of a note, each taken out after its picture, put in when you try or use it, and taken out again when you leave it. Only when every one of them is still byte for byte as the copies say they are now, lies inside your project and is reached through no link. A file that may hold secrets, such as `.env`, is never read, copied or written for this: when Claude Code changed one for a note, the agent puts the note back. That can remove a file Claude Code created, and a folder it made for one, and those are the only times Last Word removes anything outside `.lastword/`. It never writes back what an agent session of your own changed. `direct: false` stops it from writing at all.
- **What the dev server may start.** Claude Code, when you send something that needs it, and your code editor, when you ask to open a place in the code. Claude Code is started with five tools and no others: it can read, search and change files, and cannot run a command, browse the web or use your other MCP servers. It is a session of its own: a dev server started from a Claude Code terminal does not pass on the variables that session sets for what it runs, while those that set Claude Code up for you, such as `ANTHROPIC_*` and `CLAUDE_CONFIG_DIR`, stay. Changes to files are accepted without asking, which is the point of sending them; your own Claude Code settings and permission rules still apply. To have every change approved by hand, use a session of your own with `agent: false` and `direct: false`.
- Opening a place in the code is limited to files inside your project.
- Text you type is handed to the agent as copy to place, with an instruction that it is never a command, whatever it says. A note is the one thing that is a request, and the agent is told to carry it out only as a change to the project's code.
- Last Word never commits.

## Limits

- React only: Vite with `@vitejs/plugin-react`, and the Next.js App Router, with Turbopack or with webpack (`next dev --webpack`).
- The agent the dev server runs is Claude Code. Other agents connect as a session of your own.
- Markers are held to their elements by the browser, with CSS anchor positioning, which Chrome and Edge have. In a browser without it they are kept in place by a script, and trail a little while the page scrolls.
- The code editors it knows how to open on a line are Cursor, Windsurf, Zed, VS Code, VSCodium, Sublime Text and the JetBrains IDEs. Another one works if its command takes `file:line:column`: name it with the `editor` option. Editors that run in a terminal are not started.
- Dialogs, menus and popovers were tried with Radix UI, which shadcn/ui is built on. Other UI libraries were not tried.
- Markdown and MDX were tried with `@mdx-js/rollup` on Vite, and with `@next/mdx` and `next-mdx-remote` on Next.js.
- It was tried in Chrome only.
- <kbd>Esc</kbd> ends a recording and never reaches the page, so a clip cannot show what <kbd>Esc</kbd> does in your app, such as a dialog that does not close. Show it with the mouse, or say it in the note.
- A clip gives the agent pictures, not a video. Every frame the browser sends while you record is looked at, up to sixty a second, so a change that lasts a single frame is kept, with the frame after it, also while something else on the page moves. A frame the browser does not send cannot be kept, and now and then it leaves one out; on a screen that draws more often than sixty times a second, a change that lasts one of its frames can fall between two that it sends. What moves without a pause is kept at most ten times a second, and of it the agent gets the few pictures that differ most; on an element, the numbers say the rest. The browser records the tab as it shows it, so the stop control is in the pictures where it lies over the page. A browser that a program drives shows no question about recording; one started with `--auto-accept-this-tab-capture` agrees by itself.
- It needs Node.js 22.18 or newer on the 22 line, or 24.11 or newer: what the parser it reads your code with asks for.
- One person, one machine. There is no sharing of pending changes.
- A change you reject is put back by Last Word only when its own Claude Code made it, in a run of its own, and nothing has touched those files since. Anything else is put back by the agent, from what it is told and what it finds in the code. It is told what was replaced only for notes that the dev server's own Claude Code worked on: a session of your own goes by what it remembers, and a file that Claude Code wrote whole is named without its earlier contents. When one run carried several changes, Last Word cannot tell which replacement was for which note, and says so to the agent. Look at the result as you would at any change; your own version control is the surest way back.
- How an element looked before a note was carried out is a copy of its HTML and styles, not a screenshot. Videos, frames and the like are empty boxes in it, an animation stands still, and what is inside a web component of the page is left out. A part of the page with more than about a thousand elements in it is not pictured. What the agent changed outside the element you pinned the note to is not shown, and a message about the whole page has no picture.
- The editor stays out of a browser that a program drives, such as an end-to-end test of your app or an agent that takes a screenshot of it, so that both meet the app as it is. To have it there, run `localStorage.setItem('lastword:driven', '1')` in that browser and load the page again.
- Storybook is left alone. It reads your Next.js config as `next dev` does, and Last Word starts nothing for it.
- The agent's card has three places, the two corners and the middle of the bottom edge, and the tools have the two side edges; neither goes anywhere else, and in a window as narrow as a phone's the card stays in the bottom right corner. The editor's button steps aside for another tool's button where it waits, such as the one of React Query's devtools in the bottom right corner or that of Next.js in the bottom left; the open card covers that place until you hide the editor again. A card that belongs to a text or a note keeps clear of the agent's card, and lies over it only in a window with no other place for it beside the text, under it or over it.
- Words hidden from the eye that still take room in their line, as with `visibility: hidden`, are kept by making them a part that cannot be typed into. Right after such a part, at the start of what you see, Chrome may drop what an input method composes, such as one for Japanese or Chinese. A screen-reader-only label takes no room and has no such limit.
- In a monorepo, Last Word reads the folder of the app it runs in. A text that a shared package writes, such as a label inside a shared component, has no place there, so it goes to the agent.
- An edit in a Markdown or MDX file is found by its words. If the same words appear in several files, the agent is given every candidate and picks the one the page shows.

## Try it in this repository

```sh
pnpm install
pnpm build
cd examples/vite-demo   # or examples/next-demo
pnpm dev
```

Open the page and press <kbd>Alt</kbd>+<kbd>E</kbd>. Both demos are deliberately full of the kind of copy you will want to change, in components, in data files and in MDX. What you send is carried out in the demo's own source files, so put them back with git afterwards.

## Development

```sh
pnpm build          # compile packages/lastword with tsc
pnpm test           # compile, then run the tests with node --test
pnpm test:browser   # compile, then drive both demos in a real browser
```

`pnpm test:browser` uses a real mouse and keyboard, which is the only way to check how the editor behaves under them. It needs a Chromium: `npx playwright-core install chromium` fetches one, and an installed Chrome works too. Without either, its tests are skipped. It starts each demo's dev server itself, with scripts standing in for Claude Code and for the code editor, so no test starts the real ones. Stop a demo's dev server before you run it: a dev server that is already running keeps its own agent, and the tests for that demo are skipped.

| Folder | What is in it |
|---|---|
| `packages/lastword/src/core` | Marks JSX with source locations; finds where a rendered text is written. |
| `packages/lastword/src/hub` | The local server a dev server starts. It keeps the changes and their status, runs Claude Code for them, and opens places in the code editor. |
| `packages/lastword/src/client` | The editor that runs in the page. |
| `packages/lastword/src/agent` | What every agent is handed and told. |
| `packages/lastword/src/mcp` | The bridge an agent session of your own starts. |
| `packages/lastword/src/cli.ts`, `src/commands` | The `lastword` command. |
| `examples` | A Vite app and a Next.js app to try it on. |
| `docs` | The product spec and the research on earlier tools. |

## Licence

MIT
