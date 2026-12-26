# Notes and versions

Read this before you change `notes.ts`, `rounds.ts`, `trial.ts` or `work.ts` in `src/hub`, or the files in `src/client` that draw a note, its markers, its pictures or its versions. Paths are in `packages/lastword`. For the user's side, see [Notes](../notes.md) and [Versions](../versions.md).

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

- **What waits** is a note that an agent has answered, a rejection that could not be put back, a note that failed and left changes in the code, and versions of a text to pick from (`waits` in `src/client/status.ts`).
- **What counts as a decision** is **Resolve**, **Reject**, **Keep the original**, and picking from the versions of a text. An answer to the agent is not, and neither is **Use this one** on a note: the person goes on with the same note.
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

Both use `src/client/choices.ts`: one line that asks, one row of tabs, the arrow keys, and <kbd>O</kbd> held for the original. Holding <kbd>O</kbd> never takes a version that is being tried out of the code.

## Keep the versions of a text until the person decides

The hub saves them with the edits. Closing their card removes nothing. Using one does, and so does **Keep the original**.

## Hold the card still while versions of a text are flipped through

Each version is written into the text itself, so the text changes its size. `measureRoom` in `src/client/room.ts` measures the longest before anything is painted, and finds an element that none of them moves. The card keeps clear of that room and is pinned to that element. Never place it by the text as it reads now.

## Versions of an element leave the code as it was

A note can ask for two to four versions (`Edit.versions`). There is no second round.

**Build, picture, take out.** The hub's own agent builds each version in a run of its own. The page pictures it (`src/client/shots.ts`), and the hub keeps the picture for the page only. Then the hub takes the version out from the record of that build (`VersionKept` in `src/hub/ledger.ts`), as it does [for a rejection](writing-code.md#check-every-file-before-writing-any). Only when that record is not certain does an agent put the code back, from the note's `Made` record (`Rounds.nextTurn` and `Rounds.report` in `src/hub/rounds.ts`). That is so when an agent of the person's own built it, `direct` is off, the build was cut off, or a file changed.

**No other work meanwhile.** While a version may be in the code (`versions.dirty`, or `live` while it is tried), no other work is handed out. The page cannot dismiss or overwrite that note.

**Use this one** keeps the version that was tried, or puts it in from its record, without an agent. If the record is not certain, an agent builds it again. After that the note is like any other.

### Trying a version

`Trial` in `src/hub/trial.ts` puts the code of one version in, if its record is certain. It takes it out when the person:

- flips to another version or keeps the original;
- hides the editor;
- leaves the page (`Trial.pageLinked`, after `Trial.goneMs`, so that a reload keeps it);
- stops the hub (`Trial.close`). A hub that was killed does it first thing when it starts again (`Trial.leftLive`).

It does so only when every file is as it put it in. Otherwise it writes nothing, the note says which version is in the code and which file changed, and an agent puts it back when the person asks.

- **A trial outlives its card.** The marker carries the dot of the version's tab for as long as a version is in the code (`versionInCode` in `src/client/status.ts`). Opened again, the card shows that version. A page that is loaded again opens the card only if it was open (`Trials` in `src/client/trials.ts`).
- **A trial belongs to the tab that pressed "Try it" last** (`liveIn`). Only that tab takes its version out. The card in another tab says so.
- **Recording a clip is not hiding the editor.** The version stays in, to be recorded, and its card comes back afterwards.

### Comparing versions

A version is shown as its picture, in a pin over the element at its own size (`src/client/flip.ts`). The page is not changed, and flipping moves nothing of the editor's. The version being tried is the element itself.

The card first keeps clear of the element and of its largest picture (`keep` in `Spots.put`), and is kept short for that. Where the window has no such room, the card steps back to its tabs while a tab or an arrow key is held (`Peek.hold`).
