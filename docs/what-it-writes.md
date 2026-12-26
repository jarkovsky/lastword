# What Last Word writes

Last Word writes two things into your source files itself:

1. the words of a text you retyped;
2. code that its own Claude Code wrote for a note: it takes that out again, or puts it in exactly as it was.

It does either only when it is certain. Otherwise it writes nothing, the change goes to the agent, and the card says why. It never commits.

`direct: false` in the [configuration](configuration.md) turns both off.

## A text you retyped

Last Word must know the one place the text comes from. It finds it in one of three ways:

- **In the element.** The words stand between the tags of the element, or of a component that rendered it. Or they are a prop such as `label` or `title` on a component from a package.
- **By following your code.** The element shows a `const` from the same file, a property, an item of a `list.map(…)`, or a prop that another of your components passed in. Last Word follows these steps back to the string. It takes no step that your files leave open, such as a function call.
- **By searching.** The words stand in one place only: nowhere else in your project, in no JSON file, and in no package of your monorepo that the app uses. This is how it finds a list that you import from a data file. Words in a test, or words your code may use for more than showing them, do not count.

If none of these gives one certain place, or the code has changed under the page, the agent makes the change.

Then it checks its own work before it saves. The changed file must still parse, have the same structure as before, and hold your words, exactly as typed, in that place. The new file is written beside the old one and takes its place in one step, so a crash leaves no half-written file.

The page has the last word. If it does not show your text after all, the change says **The page shows something else**, and you can put it back.

## Putting a note back

When you reject a note, what was changed for it goes, and everything else stays. Last Word does this at once, without the agent, when it is certain of the result.

**It knows what was changed for each note.** Claude Code gets one note at a time. Before it starts, Last Word reads your project's files. Afterwards it keeps each file that Claude Code changed, before and after, with the changes that lead from one to the other, in `.lastword/files/`.

**When nothing else has changed those files since**, they go back to what they were, to the byte.

**When something else has**, such as another note, a text you retyped, or you saving the file, Last Word takes out only what was changed for this note. You can reject your notes in any order. Last Word is certain only when:

- no other change was made inside what this note wrote;
- no other change uses something that only this note brought, such as a class, an import or a new file ([what is looked for](#what-another-change-may-use));
- what you changed yourself is apart from what the note changed: there must be a line between them that appears only once in the file.

It checks every file before it writes any. If one is not certain, or cannot be written, nothing is changed. If the dev server is killed in the middle, the write is undone at the next start.

The agent puts the note back instead, and the card says why, when:

- one of the three is not so;
- the same file was saved by someone else while Claude Code worked on the note;
- the dev server was killed while Claude Code worked, or Claude Code was stopped before it had said all it changed;
- part of what Last Word kept for the note is missing;
- a version you are trying is in the same file;
- a file may hold secrets, such as `.env` or a private key. Last Word keeps no copy of those and never writes them;
- a file is outside your project, behind a link, in `node_modules` or a build folder, not text, or larger than 1 MB;
- the project has more than 20,000 files or 32 MB of text, or one run changed more than 50 files;
- [your own agent session](agents.md#use-your-own-session) did the work.

It keeps up to 8 MB for one run and 32 MB in all. When there are more, the oldest notes lose theirs.

[Versions of an element](versions.md#versions-of-an-element) are put in and taken out with the same checks. For them, the files must be exactly as Claude Code left them.

If a write was cut short and a file changed before Last Word could undo it, it puts nothing back until you delete `.lastword/writing.json`. The copies it made then stay beside your files, named `.<file>.lastword-…`.

### What another change may use

Last Word looks in every file that changed since the note, whoever changed it: another note, you, or a program that wrote it. It looks for the use of:

- a file the note made, and what a file exports;
- a class, an id, a variable, an animation, a layer or a mixin of a stylesheet, and a colour of a Tailwind theme;
- a name or a type that the file itself declares;
- a field of an object, a type or a JSON file, and a prop of a component;
- `'use client'`, by an event handler or a hook;
- a package that was added to `package.json`.

It goes by the words, and does not follow your code. So it sometimes leaves a note to the agent when the two have only a word in common.

**It does not see** a use that has no such word: a class name put together while the app runs (`badge-${size}`), one more argument of a function, a provider around your app, or a change that only looks right next to the other. After you reject a note, look at what you built on it.
