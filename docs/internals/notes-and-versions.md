# Notes and versions

Read this before you change `notes.ts`, `rounds.ts`, `trial.ts`, `said.ts` or `work.ts` in `src/hub`, or the files in `src/client` that draw a note, its markers, its pictures or its versions. Paths are in `packages/lastword`. For the user's side, see [Notes](../notes.md) and [Versions](../versions.md).

## A note is a conversation, and the hub holds it

- The request that stands is the edit's `note`. What was asked and answered before is its `thread`.
- An answer (`Notes.follow`) and a rejection (`Notes.reject`) send the same note again. Its picture, its place and its marker stay.
- Every agent is handed the earlier turns as data, because an agent of the person's own, or a dev server that was started again, remembers nothing. What to make of them is said beside the data, and only when such a note is in the work (`stepsFor` in `src/agent/steps.ts`).

[Reject](writing-code.md#reject-the-hub-if-there-is-no-doubt-an-agent-if-there-is) says who puts the code back.

## A message about the page is not a change that waits

It is kept as a note whose target is the page, only while the agent has it. It is removed when it is answered, has failed or is stopped. What it said lives on in the activity log. Lists and counts of changes leave it out (`changesOf` in `src/client/status.ts`).

## A marker is for what is unfinished

- **A text** that landed shows a tick for a moment, and then a quiet dot, so that the person can tell which texts they edited. The dot goes when the change is cleared or put back (`stillChanged` in `src/client/markers.ts`).
- **A note** is unfinished until the person has resolved or rejected it (`toDecide` in `src/client/status.ts`). **Clear** leaves it alone. Once decided, it has a marker only while the person looks at it from the list.

Both hold on a page that was loaded since.

## What is to decide is gone through like a to-do list

`Decisions` in `src/client/decisions.ts` keeps the order, what was decided and what was put off. Tests: `test/browser/to-decide.test.js`, and "resolving a note leads to the next one" in `next.test.js`.

- **What waits** is a note that an agent has answered or said versions for, a rejection or a version that could not be put back, a note that failed and left changes in the code, and versions of a text to pick from (`waits` in `src/client/status.ts`).
- **What counts as a decision** is **Resolve**, **Reject**, **Use this one**, **Keep the original**, and picking from the versions of a text. An answer to the agent is not: the person goes on with the same note.
- **A note whose version was chosen is done** (`versionChosen` in `src/client/status.ts`). It is kept until it is cleared, so that it can still be rejected. Answered, it is a note like any other, and what the agent makes of it is to decide again.
- **The order** is the one the page is read in, from the note that was decided and then from the top. After it come notes whose element is not on the page, then other pages, and last what was skipped.
- **A rejection holds nothing up.** The next one opens while the code is put back. If that fails, the note waits again.
- **Nothing typed is lost.** `Decisions.open` leaves the page only when nothing on it would go: no unsent words, no recording, and no words typed into a field of the app. Otherwise it says why and opens the list. Someone who is typing in the page when a decision lands is left alone.
- **The page is left only once the hub has the decision** (`Edits.settled`). A request that is cut off would bring the note back.
- **Picking from the versions of a text goes on only when they were opened from the list.** Someone who asks for versions while editing is in the middle of editing.
- **The keyboard is on Resolve**, and the button shows ↵ while it is. An <kbd>Enter</kbd> that is held down presses once, and the second click of a double click is dropped. Either would decide on a note that nobody has seen.
- **The page scrolls only when the element is not in plain sight** (`bringInSight` in `src/client/bounds.ts`), and then to the middle of the room above the agent's card.
- **What was decided stays on the list** for this tab until everything is decided and the list is closed.

## The original of a note is a picture, and the page is never changed

What an agent will make of a note cannot be shown beforehand. So the element is copied when the note is sent (`takeLook` in `src/client/look.ts`): its HTML, with every style written on the copy, since the agent may change the page's style sheets.

- It is taken when the note is first sent, and not when it is answered. The original is what a rejection goes back to.
- The hub keeps it in `.lastword/looks` and drops it with the note. No agent ever reads it.
- It is shown in a pin over the element. React's nodes are not replaced, moved or restyled. The element is hidden by `opacity` and keeps its room. Do not use `visibility` or `display`: a pin with `position-visibility` goes when its element is not visible.
- It comes back from the hub, so `lookElement` takes out anything that could run or load a page.

## Never reload the page for a note

Nothing proves that a note was carried out, so there is nothing to wait for. When the element looks exactly as in its picture, the card says so and offers the reload. It is the person's to press: they may be in the middle of something.

A picture leaves out transitions and animations, which do not show at rest. When a clip caught the element moving, or only its transitions and animations changed (`Look.moves`), the card says the change may be in how it moves, and offers no reload.

## Hold still while the original is held

An element often takes more or less room in its original form. A card that followed it would move away from the pointer that holds its button (`Peek` in `src/client/peek.ts`).

- At the press, the card is taken off its element where it stands. Nothing the editor drew is placed or drawn again until the release. The card makes way for the page, all but the button, and the other pins step back.
- The key <kbd>O</kbd> does the same while no field is typed into.
- The release ends it wherever it happens (`src/client/held.ts`). So do the window losing focus, a pointer that moves with no button down, and the card closing. The page must never be left showing what is no longer there.
- The picture is made ready when the card is drawn, so that the press shows it at once.

## Ask for versions of a text and of an element in the same way

Both use `src/client/choices.ts`: one line that asks, one row of tabs, the arrow keys, and <kbd>O</kbd> held for the original. For an element the original is the code as it was: holding <kbd>O</kbd> puts it back for as long as the key is held.

## Keep the versions of a text until the person decides

The hub saves them with the edits. Closing their card removes nothing. Using one does, and so does **Keep the original**.

## Hold the card still while versions of a text are flipped through

Each version is written into the text itself, so the text changes its size. `measureRoom` in `src/client/room.ts` measures the longest before anything is painted, and finds an element that none of them moves. The card keeps clear of that room and is pinned to that element. Never place it by the text as it reads now.

## Versions of an element are said, and put in the code one at a time

A note can ask for two to four versions (`Edit.versions`). There is no second round.

**Said, not written.** The agent names the changes that make each version and changes no file: `{ says, changes: [{ file, from, to }] }`, where `from` stands in the file exactly once and an empty `from` makes a new file (`VERSIONS` in `src/agent/steps.ts`). The hub's own agent gets one run for all of them, with tools that only read and with the files it is likely to need in its prompt (`Runner.sayVersions`, `src/hub/handed.ts`). An agent of the person's own gives them in `report_edits`. No agent writes a version into the code, so no picture of it is needed, and no page has to be open.

**Worked out by the hub.** `filesOf` in `src/hub/said.ts` applies a version's changes in memory to the files as they are and gets whole files, before and after. That is the same record as that of a run, with each replacement as a call that says its place, and with the same limits: inside the project, text, no secrets. A change that does not fit exactly gives a version that is not offered, and its tab says why (`Version.notKept`). So does code that no longer parses (`parsed`). Every version is made from the code without any: one said while another is in the code is worked out on what was under it. The hub keeps only what the agent said (`Ledger.version`), and works the files out again each time a version goes in, so a version follows what changed in your code since.

**Line ends.** Claude Code shows a file without its byte-order mark and with plain line ends in place of Windows ones. `src/hub/replace.ts` is the one place that knows, for versions and for the calls of runs: `swapOnce` finds a text whatever its line ends, and says what to put where with those the file has.

**As the answer is written.** Claude Code streams its answer. `saidSoFar` reads the versions that stand whole in it so far, and `Rounds.said` offers each at once. The page shows the first as soon as it is there, if the note's card is open (`Flip.first`).

**What does not fit is asked for once more**, with the reason, and never a third time. Claude Code is started a second time for those alone, before the next note has its turn (`Runner.makeVersions`), with the files as they are without any version, since the person may have one on show. The others can be looked at meanwhile, and `versions.again` says which are being made again. An agent of the person's own hears it in the answer of `report_edits`. The page is shown none before its second report (`Rounds.leftOff`).

**An agent that reads the files itself reads them without a version.** One of the person's own does, for as long as it makes versions. None of another note goes in meanwhile (`Trial.readFor`): the agent would take it for the code, and what it says would fit nothing afterwards. The hub's own agent is handed the files as they are without any version.

**No other work while a version is in the code** (`versions.live`). The page cannot dismiss or overwrite that note. Work that is sent meanwhile waits (`Work.offered`), and the head of the agent's card says for which version (`waitsFor` in `src/client/status.ts`).

**No version goes in while the hub's agent is at work in the code**, whichever note it is on, and also when that was taken back meanwhile (`Ledger.atWork`). The next run on a note that waits starts in the same moment as the last one ends, so no version gets in between them. So neither the agent nor a census ever reads one.

**Use this one** leaves the version in the code, or puts it in. No agent is needed. What it changed is a change of the note from then on, [in the histories of its files](writing-code.md#put-code-back-only-from-a-complete-record). So it can be rejected like any other note, also when something else was changed in the same files since. The state that says which version was chosen is saved first, then the histories, and `live.json` goes last. A hub that is killed in between does the rest when it starts (`Trial.leftLive`).

### The version on show is the code

`Trial` in `src/hub/trial.ts` puts one version in the code. There is one in the whole project, never one for each note: showing a version takes out whichever is there. `planSwap` in `src/hub/restore.ts` makes one plan of both, and it is written all or nothing, [as a rejection is](writing-code.md#check-every-file-before-writing-any). A flip is one write. Then the hub [tells the dev server](telling.md) and the page shows the version itself.

- **What the code was is on disk first.** `.lastword/live.json` (`src/hub/live.ts`) holds the files of the version that goes in and of the one that comes out, before and after. It is written before any source file. If it cannot be, nothing is written, and the note says so. A hub that was killed at any moment finds there what may be in the code, takes out what is (`Trial.leftLive`), and deletes the file.
- **The files are asked before the version that is in is taken out** (`stillIn`). A file that is as it was before the version is back already, as after a `git checkout`: the version is out of it. A file that is neither was changed since. Then nothing is written, the note says which version is in the code and which file changed, and an agent puts it back when the person asks (`Trial.stuck`).
- **They are asked again when a version is used** (`Trial.complete`). What `git checkout` put back meanwhile goes in once more, so the code holds all of the version that the note says is in it.
- **A version that does not fit any more** is not put in, and the one in the code stays.
- **Every edit has the places it had once the original is back**: a note its element, a retyped text its element and its words. `live.json` holds the places of all of them from before the first version, and each flip moves them from there (`placesWithout` and `pinEdits` in `src/hub/carry.ts`). Never move them from one version to the next: what is not certain adds up.
- **What was made on something only the version has gets no other place** (`EditTarget.gone`). Another element stands at that line once the version is out. The page marks none, an agent is told that the element is gone, and Last Word writes no such text. It has its places again when the same version goes in (`Trial.lost`).
- **What Last Word writes itself does not wait for the version.** To reject another note, or to write a retyped text into a file of the version, `Trial.aside` takes the version out, does the work, and puts the version in again if it still fits. For a rejection it does so whatever files the version changed, because the hub reads all that were touched since the note. The dev server hears of it as one write (`DevServers.asOne`). A version that cannot be taken out stays, and what it changed is then no change to go on from: the rejection waits for the agent, and the hub tries again before that. A text is certain only where it stands without the version too: in the same element, or at the very place the page showed (`Trial.textWithout`). The same words somewhere else are other words. Words that are not certain go to the agent, and wait.

Tests: `test/one-version.test.js`, which kills the hub at each change it makes to the disk, and `test/one-note.test.js` for versions among the runs of other notes.

The version comes out when the person:

- flips to the original or keeps the original;
- hides the editor;
- leaves the page (`Trial.pageLinked`, after `Trial.goneMs`, so that a reload keeps it);
- stops the hub (`Trial.close`).

More rules:

- **A version outlives its card.** The marker carries the dot of the version's tab for as long as a version is in the code (`versionInCode` in `src/client/status.ts`). Opened again, the card shows that version. A page that is loaded again opens the card only if it was open (`Trials` in `src/client/trials.ts`).
- **A version belongs to the tab that flipped to it last** (`liveIn`). Only that tab takes it out. Every tab shows it, since it is the code.
- **The card outlives its element.** A version that does not run can take the element off the page. The card of a note whose version is in the code stays where it was (`ElementCard.placed`), since its keys are the way back. When the element is drawn anew, the card moves over to it.
- **The page is the person's while a version is on show.** The editor's tools step back (`VersionsCard.show`), and the card stays open over clicks on the page.
- **Recording a clip is not hiding the editor.** The version stays in, to be recorded, and its card comes back afterwards.
- **A flip is not news.** It is no line of the activity and is not told to agents. Only **Use this one** is (`Ledger.tellAgents`).

### A version that does not run

Code that does not parse is not offered at all. The rest only the page can tell (`Ran` in `src/client/ran.ts`). It tells the hub, which keeps it (`Version.broken`), so the mark outlives the page.

- **It does not compile:** Vite says so to the page (`PageCode.broken`). It counts only if it was said after the version went in. Under Next.js it is read from Next's own dialog.
- **It breaks the page:** the note's element is gone, and an error that nothing caught came since, or the page is still empty after the time that `Code.sure` gives. An element that is only gone may be what the version is about, and nothing is said. Nor is it after the page was loaded again with the version in it: an app that waits for its data is empty too, and may throw.

A version that is marked can still be flipped to and used. The mark goes when the page shows the element with it after all.

Vite loads the page again for the change that follows an import it could not find. The plugin keeps it from that for writes of the hub (`replaced` in `src/vite.ts`), since stepping away from a version must not cost the person their page.

### What a version changes besides the element

- **Components** (`src/hub/reach.ts`), once the version is said: which components it changes, and where else in the code those are used. A use on the way to the element does not count, nor one inside a component that only the element uses, nor one in a test or a story. The code is read without any version.
  - Nor does a use that shows the same as before. Agents often give a component a new prop that only the element passes. `src/core/drawn.ts` reads the component's code before and after with the props of that use, works out what depends on fixed ones, and compares the two. What it cannot work out counts as a change.
  - In a large project this means parsing hundreds of files. So the version can be compared first, and the files are read a little at a time (`ProjectIndex.warm`). The hub answers meanwhile.
- **Style rules** (`src/client/reach.ts`), on the page, for a version that changes a style sheet (`Version.styles`): the rules the page has with the version, held against those it had before. The elements outside the note's that the changed rules apply to are counted, in any state such as `:hover`. A rule for the whole page counts as that.
- **What the same code draws** (the same file), such as the other items of a list. How those elements were is kept, and held against how they are with the version.

The last two compare the page with the original on show (`PageReach.before`). So nothing is said when the page was loaded with the version, nor once something else was written under it, such as a note that was rejected, until the original has been on show again.

### What the card says of a version

Under the tabs stand what the agent says of the version, and one fact, the one that matters most (`factOf` in `src/client/versions.ts`): that it does not run, what else it changes, or that it is in the code. Each has up to two lines, and the room for all four is always kept. Never add a line that only some versions have: the card would move while the person flips. A fact that is not known yet is left out, not replaced a moment later.

### Comparing versions

`Flip` in `src/client/flip.ts` knows which version is on show: the one in the code, or the one asked for while the hub has not answered. The next one is asked for only once the page has the one before (`Code.arrived`), and of the keys pressed meanwhile the last counts. So a page never falls behind the keys, and it ends on the same version as the files and the card. A decision waits for the version on its way and drops the ones behind it (`Flip.settle`): the hub has no versions to show after that. <kbd>O</kbd> held puts the original in the code and the version back at the release.

The card keeps clear of the most room the element has taken so far (`Flip.room`). Where the window has no such room, the card steps back to its tabs while a tab or an arrow key is held (`Peek.hold`), and otherwise [stays where it lies](editor-ui.md#where-things-stand).
