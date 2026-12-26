# What Last Word writes

Last Word writes two things into your source files itself:

1. the words of a text you retyped;
2. code that its own Claude Code wrote for a note, taken out or put in again exactly as it was.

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

The words go into your code also while a [version of an element](versions.md) is in it: the version steps aside for a moment and is put in again.

## Putting a note back

When you reject a note, your code should be exactly as it was. Last Word does this at once, without the agent, when both of these hold:

- **It knows everything that was changed.** Before Claude Code starts on a note, Last Word reads your project's files. Afterwards it keeps a copy of each file Claude Code changed, before and after, in `.lastword/wrote/`.
- **Nothing has touched those files since.** Each must be, to the byte, what Claude Code left. One that is as it was before the note, for example after `git checkout`, is left alone.

It checks every file before it writes any. If one cannot be written, the others go back. If the dev server is killed in the middle, the write is undone at the next start.

The agent puts the note back instead when:

- a file was also changed by something else, such as you saving it;
- the dev server was killed while Claude Code worked, or Claude Code was stopped before it had said all it changed;
- the run carried other changes too;
- a file may hold secrets, such as `.env` or a private key. Last Word keeps no copy of those and never writes them;
- a file is outside your project, behind a link, in `node_modules` or a build folder, not text, or larger than 1 MB;
- the project has more than 20,000 files or 32 MB of text, or one run changed more than 50 files;
- [your own agent session](agents.md#use-your-own-session) did the work.

It keeps copies up to 8 MB for a note and 32 MB in all. When there are more, the oldest notes lose theirs.

[Versions of an element](versions.md#versions-of-an-element) are put in and taken out in the same way, with the same checks. The agent changes no file for them: it says each version as replacements, and Last Word writes the one you look at. A version is written only if each text it replaces stands in its file exactly once, the file is in your project, is text, and holds no secrets, and what your code was is saved in `.lastword/live.json`. One version is in your code at a time.

If a write was cut short and a file changed before Last Word could undo it, it puts nothing back until you delete `.lastword/writing.json`. The copies it made then stay beside your files, named `.<file>.lastword-…`.
