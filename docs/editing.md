# Editing text

Last Word starts as one small round button in the corner of your app. Click it, or press <kbd>Alt</kbd>+<kbd>L</kbd> (<kbd>Option</kbd>+<kbd>L</kbd> on a Mac), and two things appear: three tools at the right edge, and the agent's card at the bottom.

| Tool | Key | What it does |
|---|---|---|
| **Use the page** | <kbd>Esc</kbd> | Your app works as it always does. |
| **Edit text** | <kbd>Alt</kbd>+<kbd>E</kbd> | Click a text and retype it. |
| **Note** | <kbd>Alt</kbd>+<kbd>N</kbd> | Click anything and say what should change. See [Notes](notes.md). |

While **Edit text** or **Note** is on, clicks go to the editor and not to your app. To edit inside a dialog or a menu, open it first and then switch the tool on.

## Retype a text

Choose **Edit text**, click a text and type.

| To | Do this |
|---|---|
| Finish | <kbd>Enter</kbd> |
| Cancel | <kbd>Esc</kbd> |
| Go to the next or the previous text | <kbd>Tab</kbd>, <kbd>Shift</kbd>+<kbd>Tab</kbd> |
| Open the line in your code editor | <kbd>Alt</kbd>+click, or **Open in code editor** on the card |
| Ask for something other than new words | **What should change about this text?** on the card |
| Try other wordings | **Ask for versions** on the card. See [Versions](versions.md). |

Retyping changes words and nothing else. For bold text, a link, or a block added or removed, leave a note.

The card beside the text tells you what to know before you send:

- **Also changes 3 other places.** The same place in your code feeds other texts on this page. They change together.
- **Data, not written in your code.** The text comes from a database, an API or a translation file. It cannot be retyped, but it can carry a note.

In a text that mixes the two, such as "3 invoices are due", you change the words and the data stays.

Words that the page hides, such as a label for screen readers, are left as they are.

## Send

Changes collect across all pages of your app, and survive a reload. Nothing touches your code until you press **Send** on the agent's card, or <kbd>⌘</kbd>+<kbd>Enter</kbd> (<kbd>Ctrl</kbd>+<kbd>Enter</kbd> on Windows and Linux).

Last Word writes a retyped text into your code itself when it is certain of the place. Otherwise Claude Code does it. [What Last Word writes](what-it-writes.md) says when.

With **Live** on, each change is sent a moment after you make it.

## Follow a change

Each changed element carries a marker. Click it to see the old and the new text, what the agent said, and what you can do next. [Statuses](statuses.md) explains every line you may read there.

Hold **Hold to see original**, or the <kbd>O</kbd> key, to see the old text in the page.

A text that has landed keeps a small green dot, so you can tell which texts you edited. Click the dot to look at the change again or to **Revert** it. **Clear** on the agent's card removes the dots and leaves your code alone.

The first line of the agent's card counts your changes. Click it for the whole list: first what waits for you to [decide](notes.md#go-through-what-waits), then the rest, page by page. Clicking an item that is on another page takes you there and opens it.

## Move things out of the way

Drag the tools up, down, or to the left edge. Double-click the dots at their top to put them back. Drag the agent's card by its first line to either corner or to the middle. In a window as narrow as a phone's, the card stays in the right corner.

When the cursor is in a field of your app, <kbd>Alt</kbd>+<kbd>E</kbd> and <kbd>Alt</kbd>+<kbd>N</kbd> are left to that field. <kbd>Alt</kbd>+<kbd>L</kbd> works from anywhere.
