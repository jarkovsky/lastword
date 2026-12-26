# Writing source files

Read this before you change `src/core`, or `direct.ts`, `texts.ts`, `restore.ts`, `record.ts`, `census.ts`, `ledger.ts` or `carry.ts` in `src/hub`. Paths are in `packages/lastword`. What a user is promised is in [What Last Word writes](../what-it-writes.md).

## Write two things, and only when certain

Nothing the dev server runs writes a source file, but for:

- **the words of a retyped text.** `placeFor` in `src/hub/direct.ts` decides whether the place is certain; `rewriteText` in `src/core/write.ts` makes the change;
- **code that the hub's own agent wrote for a note**, put back or put in again exactly as it was, by `src/hub/restore.ts`.

Each says no when it is not sure. The change then goes to the agent, which can read around the place.

To widen either, add a test for the new case and one for its nearest refusal: in `test/write.test.js` or `test/direct.test.js` for words, in `test/restore.test.js` or `test/trial.test.js` for code. In the same commit, change [What Last Word writes](../what-it-writes.md) and [Safety](../safety.md).

(`lastword setup` writes your app's config, once, when you run it.)

## Write a retyped text only where nothing else could be its place

There are three ways to be certain.

- **The element.** The words stand between the tags of the element, or of a component that rendered it. A fixed prop counts only on the component element the page names first, only for a text in no element of the project's own, only when its name reads as copy, only when nothing else handed to the element could be the words (`propShown` in `src/core/props.ts`), and only when no linked package holds the words. Any other prop is the tracer's to follow.
- **The tracer.** `traceText` in `src/core/trace.ts` follows the code from the element to the string. The place is certain whatever else holds the words, so the tracer must stop at anything the files alone do not settle. The comment at its head says what it follows, and each stop says what would go wrong without it.
- **The search.** The words stand in one place only. No other file of the project may hold them, no JSON file, and no linked package (`linkedPackages` in `src/core/packages.ts`), because a page shows a shared component's own text too. If a file the page named could not be read, the search proves nothing.

`callers` are the ancestors of the element, not the code its text came through. Data handed to an ancestor proves nothing, and neither does a fixed prop of one.

Output folders (`dist`, `build`, `out`, `coverage`, `public`) are left out only at the root or beside a `package.json`. Deeper down, a folder of that name may hold pages.

## Check a retyped text before and after

- A traced place and a prop are written only from stamps no older than the files they name, and only when every element of the file stays where it was. An edit keeps its stamps to be put back with.
- The changed file must parse, have the same structure as before, and read as typed at that place.
- The file is read once more just before it is replaced, and must be as it was. The new text goes into a file beside it, which is renamed over it (`replaceFile` in `src/hub/files.ts`).
- A file that holds a version of a note is written without the version, which [steps aside](notes-and-versions.md#the-version-on-show-is-the-code) meanwhile. What was found with the version in the code has to be the same text without it.

## Let the page prove what was written

An edit written directly is `landed` as soon as the file is saved, with `confirmedBy: 'source'` and `direct: true`. The page goes on watching it, as it does one an agent reported (`unproven` in `src/client/proof.ts`).

- If the page never shows the new text, the edit becomes a `mismatch`. Sent again, the hub first puts the file back, then hands the edit to the agent.
- An agent's change that the hub found in the code (`confirmedBy: 'source'` without `direct`) is watched the same way. The hub counts the words across the project, and would find them just as well if the agent changed the wrong place.
- An element that reads neither wording is reported as it reads, and carries the edit's marker.

## Put code back only from a complete record

The hub's own agent changes files. To undo that, the hub needs to know every file as it was before and after.

1. Before a run on a note, it reads the project's files (`Census.gather` in `src/hub/census.ts`), a few at a time so that it goes on answering the page. A file that changes meanwhile is not known to the census. The agent starts once it is done.
2. One run of the hub's own agent on edits goes at a time (`Runner` in `src/hub/runner.ts`), so no census is taken over another run's work.
3. After the run, `recordTurn` in `src/hub/record.ts` plays the agent's tool calls on each file it named. The file is kept, whole, only if that gives exactly what the file holds now.

The record is marked `incomplete`, and never written from, when:

- something else changed one of the files, or the run carried other edits;
- a file is outside the project, behind a link, not text, or larger than is kept;
- a file may hold secrets;
- the run was stopped before it had said all it changed, and a file it did not name has changed;
- the hub was killed during the run. `Ledger.began` in `src/hub/ledger.ts` marks a run as cut off from its start until `Ledger.ended`, so that a killed hub leaves a record that says so;
- an agent of the person's own did the work.

Never repair such a record. The agent puts the code back instead.

`.lastword/wrote` holds one file for each note, and at most 32 MB in all. The oldest notes are let go first, but not one that an agent has in hand. What a version in the code replaced is kept apart from them, in `.lastword/live.json`.

## Check every file before writing any

`writePlan` in `src/hub/restore.ts` is the one way whole files are written.

- Before the first write, every file must be byte for byte as the record says, inside the project through no link, outside `node_modules`, `.git` and `.lastword`, and no file that may hold secrets.
- Each file goes to one beside it and is renamed over it, after one more check. If one fails, those already written go back. Every file is read back.
- What is about to be written is noted first, in `.lastword/writing.json`. A hub that was killed undoes the write when it starts again (`recover`), and touches only files that still hold what it wrote. If one was changed since, nothing more is put back until the person deletes that file. A write that is done renames that note to `written.json` until nothing of it is left beside the files.

## Never copy or write a file that may hold secrets

`secretLike` in `src/hub/secrets.ts` is the one list of them. No census reads one, no record keeps one, nothing writes one. A copy kept by an earlier release is dropped when it is read. Only the pieces an agent replaced in one are kept, like any replacement (`Made`).

## Reject: the hub if there is no doubt, an agent if there is

The hub keeps two records of its own agent's work on a note. Neither is ever told to a page.

- **Whole files** (`Wrote`), for the hub itself. `Notes.reject` in `src/hub/notes.ts` writes back from them at once. The note is then marked `direct`, its thread gets a turn `by: 'lastword'`, and no agent is called. The code goes first and the note after it: a hub that is killed in between leaves a note that can be rejected again. A file that is already as it was before the note, then or after a `git checkout`, has nothing to put back (`toDo` in `src/hub/restore.ts`).
- **Replacements** (`Made`), for an agent. They are read from the tool calls (`src/hub/claude.ts`), in order, including those of runs that were stopped or that put things back. Undone last first, they lead back to the original code. A list with a gap says so (`MadeLog.partial`), and the agent is told.

A note that an agent of the person's own took (`Work.takeEdits`) or reported on is always put back by an agent, whatever is kept. With `direct` off, the hub puts nothing back.

## Give each refusal a code

`direct.ts`, `write.ts` and `restore.ts` give a reason as a code. `src/shared/why.ts` turns it into the line a person reads, and it is the only place that does. A code without a line does not compile. Add a case to `test/why.test.js` when the line depends on more than the code.

The reason is kept on the edit as `notWritten`. Never show the dev server's own words.

## Never put a note on the wrong element

When code around a note's element changes, the note must follow it or say it is lost. There are three ways to follow, tried in this order. None of them guesses.

1. **The hub carries the place across the change** (`carryPlaces` in `src/hub/carry.ts`). It needs the whole file before and after, so it works for what its own agent was seen to write and for what Last Word wrote itself. Retyped texts are carried in the same way, with the place of their words.
2. **The page counts elements of the same tag in the file** (`EditTarget.among`, read by `Finder.placed` in `src/client/finder.ts`). There must be as many as before, and every other one must read as it did.
3. **The page counts elements written at the same place** (`Look.index`), such as the cards of a list. There must be as many as when the picture was taken.

When all three say no, the card says the element is not on the page.
