# Writing source files

Read this before you change `src/core`, or `direct.ts`, `texts.ts`, `restore.ts`, `record.ts`, `census.ts`, `ledger.ts`, `histories.ts`, `apart.ts`, `needed.ts`, `names.ts`, `replace.ts` or `carry.ts` in `src/hub`. Paths are in `packages/lastword`. What a user is promised is in [What Last Word writes](../what-it-writes.md).

## Write two things, and only when certain

Nothing the dev server runs writes a source file, but for:

- **the words of a retyped text.** `placeFor` in `src/hub/direct.ts` decides whether the place is certain; `rewriteText` in `src/core/write.ts` makes the change;
- **code that an agent wrote for a note.** What the hub's own agent changed is taken out again when the person rejects the note, by `Ledger.putBack` in `src/hub/ledger.ts`. The version of an element that the person looks at is put in and taken out, by `Trial` in `src/hub/trial.ts`.

Each says no when it is not sure. The change then goes to the agent, which can read around the place.

To widen either, add a test for the new case and one for its nearest refusal: in `test/write.test.js` or `test/direct.test.js` for words, in `test/apart.test.js`, `test/one-note.test.js`, `test/restore.test.js`, `test/versions.test.js` or `test/one-version.test.js` for code. In the same commit, change [What Last Word writes](../what-it-writes.md) and [Safety](../safety.md).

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

The hub's own agent changes files. To undo that, the hub needs to know every file as it was before and after, and which note each change was for.

1. **One note, one run** (`Work.takeRun`), so all that a run changes is for that note. [One note at a time](agent-and-safety.md#give-the-hubs-own-agent-one-note-at-a-time) says what else goes together.
2. Before the run, the hub reads the project's files (`Census.gather` in `src/hub/census.ts`), a few at a time so that it goes on answering the page. A file that changes meanwhile is not known to the census, unless Last Word wrote it itself (`Ledger.meanwhile`). The agent starts once it is done. When runs follow each other, a file that was not touched since the last census is not read again. A run on texts gets a census only while there is a note that can be turned down (`Ledger.follows`).
3. After the run, `Turn.end` in `src/hub/record.ts` plays the agent's tool calls on each file it named. The change of a file is kept, with its calls, only if that gives exactly what the file holds now.

Last Word may write a file that the run has changed already: the person rejects another note, or retypes a text. What the run made of the file so far goes on record first (`Ledger.settle`). It does not write while a call on that file is going on: the agent may have read the file already, and would write over it. A rejection is tried again when the run ends (`Work.takeRun`). When both wrote in the same moment all the same, the run does not go on from what Last Word wrote, and the note says that its change may be back (`Ledger.doubt`).

The record is marked `incomplete`, and never written from, when:

- something else changed one of the files during the run;
- a file is outside the project, behind a link, not text, or larger than is kept;
- a file may hold secrets;
- the run was stopped before it had said all it changed, and a file it did not name has changed;
- the hub was killed during the run. `Ledger.began` in `src/hub/ledger.ts` marks a run as cut off from its start until `Ledger.ended`, so that a killed hub leaves a record that says so;
- an agent of the person's own did the work.

Never repair such a record. The agent puts the code back instead.

`.lastword/wrote` holds one file for each note, with what is known of its runs and what an agent said of its versions. `.lastword/files` holds one for each file, with its history. Together they take at most 32 MB. The oldest notes are let go first, but not one that an agent has in hand. What a version in the code replaced is kept apart from them, in `.lastword/live.json`.

**A version on show is in no history.** The histories say what the code is without it, so that flipping leaves no trace in them. It is out of the files whenever they are compared with a history ([it steps aside](notes-and-versions.md#the-version-on-show-is-the-code)). A run that puts back a version which the hub could not take out is in none either. The version that the person uses becomes a change of its note (`Ledger.endVersions`), with its replacements as the calls (`filesOf` in `src/hub/said.ts`). From then on it is rejected like any other.

## Take out one note's changes, and leave all others

A file's history (`src/hub/histories.ts`) is what was made of it since the oldest note that can still be turned down, one change after another: for that note, for another, for a retyped text, or by someone who saved the file themselves. That last one is only found, when the file does not hold what its history says. It has no calls. A rejection that is refused puts no such change on record, because the agent may have made it and not said so yet. Texts retyped one after another are kept as one change, because each change is kept with a copy of the whole file.

When nothing else was changed in the file since the note, the file goes back to what it was, whole. Otherwise `without` in `src/hub/apart.ts` works out the file without the note. It goes by place, and not by the words of the calls:

- Every call is played on what the file held, so the place it changed is known. All calls of a change together must give what the file held after it.
- An agent quotes a line to say where to add one. What a call quotes and does not change is no part of the change (`narrowed`). So the next note may change the quoted line.
- The note's parts of the file, with what would stand there without it, are followed through all that was changed since.
- A change inside one of them is made on top of the note, and then there is no answer. Neither is there when a line was added just where the note took one away, because its order is not known. Where equal lines stand side by side, each one that a call may have changed counts as changed.
- A line goes with the line end after it, however a call quoted it. A change that meets one of the note's parts must leave the line ends there as they were (`keepsLines`). Otherwise two lines could run together without the note, such as a statement into a comment that comes back.
- Words that Last Word retyped may stand in a line that the note's call quoted, as long as the words were the same before.
- A change that was only found says no place. It is read as one run of lines that was replaced, and has to lie clear of the note's parts: between them is a line that stands once in the file. The same holds for a file that another run wrote whole.

A change can need a note without touching its lines: it uses a class, an import or a file that only the note brought. `leftWanting` in `src/hub/needed.ts` looks for that:

- `src/hub/names.ts` lists what a file brings and what it uses, each named by how it is used: `class:badge`, `import:Star`, `read:title`. A new kind of use needs a line in both lists, and one in [What Last Word writes](../what-it-writes.md#what-another-change-may-use).
- What counts is a change that stays and uses such a name more often than the file did before the note. A colour, an address, a comment and the words on the page are no names.
- **The files are read as they are on disk now**, and not as their histories last had them: the person may have saved one, and the agent may be at work in one. A file without a history is looked at when it was touched since the note was made (`ProjectIndex.touchedSince`). It is held against what the census found before the first run on the note (`Ledger.atFirst`), so what was in it by then is not built on the note. A hub that was started again does not know that any more, and then any use in the file counts. One that only a version was in and out of holds what it did, and does not count (`Ledger.lend`). It is only looked for when a name goes with the note, so most rejections cost no look at the project.
- It says no too often rather than too seldom.

One such file is enough, and nothing is written for the note at all. After a rejection the histories hold the files without that note, so the others can still be rejected, in any order. A note that is resolved keeps its changes in the histories while an older note is open. A folder that was made for the note and is still in use is left to the notes with files in it, and goes with the last of them (`Ledger.leaveTo`).

**A missing record is not an empty one.** Each run says in the note's record which files it changed (`Ran.changed`). `Ledger.putBack` compares that with the changes in the histories. A history that could not be saved, was deleted or lost its last change is found that way.

When you change `without`, try it on many made-up files as well: make a file, let several notes change it, take one out, and compare with the same changes made without that note.

## Check every file before writing any

`writePlan` in `src/hub/restore.ts` is the one way whole files are written.

- Before the first write, every file must be byte for byte as the record says, inside the project through no link, outside `node_modules`, `.git` and `.lastword`, and no file that may hold secrets.
- Each file goes to one beside it and is renamed over it, after one more check. If one fails, those already written go back. Every file is read back.
- What is about to be written is noted first, in `.lastword/writing.json`. A hub that was killed undoes the write when it starts again (`recover`), and touches only files that still hold what it wrote. If one was changed since, nothing more is put back until the person deletes that file. A write that is done renames that note to `written.json` until nothing of it is left beside the files.

## Never copy or write a file that may hold secrets

`secretLike` in `src/hub/secrets.ts` is the one list of them. No census reads one, no record keeps one, nothing writes one. The Claude Code that the hub starts is refused them by rules of its own, from the same file. A copy kept by an earlier release is dropped when it is read. Only the pieces an agent replaced in one are kept, like any replacement (`Made`).

## Reject: the hub if there is no doubt, an agent if there is

The hub keeps two records of its own agent's work on a note. Neither is ever told to a page.

- **The histories of the files**, for the hub itself. `Notes.reject` in `src/hub/notes.ts` takes the note's changes out at once. The note is then marked `direct`, its thread gets a turn `by: 'lastword'`, and no agent is called. A file that someone has put back already, as with `git checkout`, is left as it is (`Histories.without`). When the hub could not do it, it tries once more when the agent would take the note: what stood in the way, such as a version that could not be taken out, may be gone.
- **Replacements** (`Made`), for an agent. They are read from the tool calls (`src/hub/claude.ts`), in order, including those of runs that were stopped or that put things back. Undone last first, they lead back to the original code. A list with a gap says so (`MadeLog.partial`), and the agent is told.

The code goes first, then the state that says the note is put back, and last the record of the note (`Ledger.tookOut`). A hub that is killed before the state is saved leaves a note that can be rejected again. One that is killed after it drops the record when it starts.

A note that an agent of the person's own took (`Work.take`) or reported on is always put back by an agent, whatever is kept. One that such an agent only said versions for is not: it changed no file, and the hub knows what the version changed that was used. With `direct` off, the hub puts nothing back.

## Give each refusal a code

`direct.ts`, `write.ts` and `restore.ts` give a reason as a code. `src/shared/why.ts` turns it into the line a person reads, and it is the only place that does. A code without a line does not compile. Add a case to `test/why.test.js` when the line depends on more than the code.

The reason is kept on the edit as `notWritten`. Never show the dev server's own words.

## Never put a note on the wrong element

When code around a note's element changes, the note must follow it or say it is lost. There are three ways to follow, tried in this order. None of them guesses.

1. **The hub carries the place across the change** (`carryPlaces` in `src/hub/carry.ts`). It needs the whole file before and after, so it works for what its own agent was seen to write and for what Last Word wrote itself. Retyped texts are carried in the same way, with the place of their words.
2. **The page counts elements of the same tag in the file** (`EditTarget.among`, read by `Finder.placed` in `src/client/finder.ts`). There must be as many as before, and every other one must read as it did.
3. **The page counts elements written at the same place** (`Look.index`), such as the cards of a list. There must be as many as when the picture was taken.

When all three say no, the card says the element is not on the page.
