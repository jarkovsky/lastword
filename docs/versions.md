# Versions

Ask for a few versions, compare them in the page, and keep one. This works for the words of a text and for the look of an element.

Both work the same way: one tab for each version, <kbd>←</kbd> and <kbd>→</kbd> to flip through them, and <kbd>O</kbd> held to see the original. They wait under a marker until you decide, through reloads too. Every version is the real thing in your running page, never a picture of it.

## Versions of a text

Click a text in **Edit text** and press **Ask for versions**. You get four; **−** and **+** choose from two to eight.

Each version is shown in the text itself. <kbd>Enter</kbd> takes the one you see. It then waits to be sent like anything you typed. To steer, write "shorter" in the field and press **Ask again**. **Keep the original** turns them all down.

## Versions of an element

In the box of a note, switch on **Ask for versions**. You get three; choose from two to four. Say what they should try, or leave the note empty and let the agent decide.

The agent works the versions out in one go and changes none of your files. Each version is real code. Last Word puts one at a time into your source files while you look at it, and your running page shows it. Nothing is a picture: hover it, click it, open its menus, resize the window.

- The first version shows by itself as soon as it is there, if you keep the note's card open. The others follow.
- <kbd>←</kbd> and <kbd>→</kbd> flip. Each press swaps the version in your files for the next one, and the page follows without loading again. The first tab, or <kbd>O</kbd> held, is your code as it was.
- **Use this one** keeps the version you see. It is already in your code, so nothing more is written. The note is done. It stays in the list until you clear it, so you can still answer or reject it. Rejecting takes out what the version changed, and leaves what else you changed since.
- **Keep the original** ends the note with your code as it was, byte for byte.

Both are decisions: the [next note that waits](notes.md#go-through-what-waits) opens.

What the rest of your page holds stays where the framework keeps it: a form you filled in, a dialog that is open. What is inside the element you compare starts anew when its code changes.

### While a version is on show

The version is in your source files. **If you commit now, you commit it.** Everything that reads your files sees it, such as a type checker or tests that watch them.

Only one version is ever in your code. Look at a version of another note, and the first one comes out. It stays in when you close the card, and the note's marker shows a dot meanwhile. It comes out when you:

- flip to the original or keep the original;
- hide the editor;
- leave the page or close it (a reload is fine);
- stop the dev server. If the dev server was killed, the version comes out when it starts again.

**Your code is saved first.** What it was is on disk before a version goes in. If that cannot be done, for example because the disk is full, the version does not go in and the card says why.

**A file you saved meanwhile is left alone.** Last Word swaps or takes out a version only if every file it changed is still exactly as it put it in. Otherwise it writes nothing, and the card names the file. **Use this one** then keeps the code as it is, and **Put the code back** asks the agent to undo the version. If you undid the version yourself, for example with `git checkout`, it is out.

You can go on working while a version is in your code:

- **A text you retype, or another note you reject, is written at once.** The version steps aside for the write and is put in again.
- **What you change on something that only a version has goes with that version.** It is marked on the page again when you flip back. If it no longer fits, it stays out and its tab says why.
- **The agent waits.** What you send goes out once the version is out or you have chosen it. The agent's card says "1 waiting for version 2".
- **No version goes in while the agent changes your code for a note.** The card says so. Flip once it is done.

### What else a version changes

The card says when the version you look at changes more than its element:

- **A component used elsewhere:** "It also changes Card in 3 other places."
- **A style rule that applies to other elements too, or a list whose other items change as well:** "It also changes 5 other elements on this page."

It says only what it is certain of, so there can be more. A component is looked up in your code, but one wrapped in a call such as `memo()` is not. A place where it looks the same as before is not counted, as when only your element gets a new option. Style rules and lists are looked up on the page you are on.

### When a version does not fit or does not run

A version that does not fit your code is made once more, and its tab shows that it is being worked on. You can look at the others meanwhile. If it still does not fit, its tab is struck through and says why. Click that tab to try it again, for example after you changed the file back.

A version is made from your code as it was when you asked. If you change a file afterwards, a version that touches it is made again from your new code, where what it replaces still stands there. Where it does not, its tab is struck through and says why.

A version can be wrong code: it may not compile, or break the page. Its tab then gets a red mark, and the card says what went wrong. Flip to another, or to the original, and the page is right again. The card stays open for that, even when the element it belongs to is gone from the page.

### Other agents

An [agent session of your own](agent.md#use-your-own-session) says the versions in the same way, and they are put in your code in the same way. It reads your files while it works, so the versions of another note cannot be looked at until it is done. With `direct: false` Last Word writes no code itself, so it cannot show versions.

How fast the page follows is up to your dev server. See [Limits](limits.md).
