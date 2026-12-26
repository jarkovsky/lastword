# Versions

Ask for a few versions, compare them in the page, and keep one. This works for the words of a text and for the look of an element.

Both work the same way: one tab for each version, <kbd>←</kbd> and <kbd>→</kbd> to flip through them, and <kbd>O</kbd> held to see the original. They wait under a marker until you decide, through reloads too.

## Versions of a text

Click a text in **Edit text** and press **Ask for versions**. You get four; **−** and **+** choose from two to eight.

Each version is shown in the text itself. <kbd>Enter</kbd> takes the one you see. It then waits to be sent like anything you typed. To steer, write "shorter" in the field and press **Ask again**. **Keep the original** turns them all down.

## Versions of an element

In the box of a note, switch on **Ask for versions**. You get three; choose from two to four. Say what they should try, or leave the note empty and let the agent decide.

The agent builds the versions in your code one after another. After each one the page takes a picture and the code is put back. When all are ready, your code is as it was before the note. Keep a page with the element open meanwhile, since that page takes the pictures.

Flipping through versions shows their pictures and writes nothing.

- **Try it** puts a version into your code, so that you can use it for real. Flip to another and it comes out again.
- **Use this one** keeps a version. The note then waits for you to answer, resolve or reject it like any other.
- **Keep the original** ends the note with your code as it was.

### While you try a version

The version is in your source files. **If you commit now, you commit it.**

It stays there when you close the card, and the note's marker shows a dot meanwhile. It comes out when you:

- flip to another version or keep the original;
- hide the editor;
- leave the page or close it (a reload is fine);
- stop the dev server. If the dev server was killed, the version comes out when it starts again.

Last Word takes a version out only if every file it changed is still exactly as it put it in. If you saved one of them meanwhile, it writes nothing, and the card names the file. **Use this one** then keeps the code as it is, and **Put the code back** asks the agent to undo the version.

**Try it** is offered only for versions built by the Claude Code that the dev server runs. Versions built by an [agent session of your own](agents.md#use-your-own-session) stay pictures.
