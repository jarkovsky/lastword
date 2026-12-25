# Last Word: product spec

Draft from a product interview on 12 December 2026, revised on 13 December after the first trial of a working version, when it also got its name: the agent writes the first draft of the copy, and the person gets the last word. What that trial changed is listed at the end.
Prior art is in [research/inline-copy-editing-prior-art.md](research/inline-copy-editing-prior-art.md).

## Problem

Developers who build with coding agents end up with pages whose copy the agent wrote, and it reads that way. Rewriting it through chat is slow for three reasons at once:

- You have to describe which text you mean, and you no longer know the codebase well enough to find it yourself.
- You can't judge wording in a chat box. You need to see it in place: how it wraps, how long it is, how it reads next to the rest.
- Every small change is a prompt, a wait and a check.

## Target user

- **First:** the developer who runs the agent, on their own machine, against a local dev server.
- **Later:** teammates who don't write code but are comfortable with git and can run the project locally.
- **Not:** clients or outside reviewers working from a preview link.

## Where this stands

Retyping text on a page and handing the result to an agent already exists. Grok Build (formerly Cursor) has it for its own agent, and about a dozen small free browser extensions do it for any agent. Those tools send the old and new strings and leave the agent to search for them.

This product knows where every text comes from before you send. Everything that sets it apart follows from that: it can show how far an edit reaches, lock the part of a text that is data, confirm that each edit landed, and open the right line in your code editor.

## Principles

1. **You decide the words.** The tool proposes wording only when you ask, and nothing it proposes reaches the code until you pick it and send.
2. **You watch the page, not the chat.** Everything you need to know about an edit is shown on the element you edited while it is unfinished, and what the agent is doing is shown in the page as it happens. Once a change has landed the page is left clean, so what you look at is your app. You never have to go to a terminal.
3. **Nothing to connect.** The dev server runs the Claude Code you already have for what you send. An agent session of your own can connect instead, and then takes the work.
4. **What is certain is done at once; what needs judgement goes to the agent.** A retyped text whose place in the code is beyond doubt is written there by the tool itself. Everything else, and anything it is not sure of, is the agent's.
5. **It teaches the agent.** It ships its own instructions, so any agent that connects does the job properly.
6. **Free and open source, built to the standard of a paid product.**
7. **Out of the way until called.** It is a dev dependency in someone's app. Until they ask for it, it shows one small button and changes nothing about how the app looks or behaves.

## Core features

### Editing on the page

With the project running in dev mode, two things can be done to the page, each in its own mode:

- **Retype** a text that is already there. Only the words change.
- **Pin a note** to any element, for everything that is not a change of words: remove this, add one more, make it bold, link it, move it. Notes travel in the same batch.

Two rules cover text that is not a simple string in one place:

- **Text that mixes in data.** In "Welcome back, Sam" or "3 projects", only the fixed part is editable. The data part is visibly locked.
- **Shared text.** When the text you edit also renders elsewhere, the element shows the reach before you send ("also changes 8 other places"). Sending changes all of them. You can back out.

The file a text is written in is not shown on the page. One click opens it in your code editor, on that line.

### Suggestions on request

Select a text and the tool can propose wording for it. There are two ways to ask:

- **Ask for versions.** Choose a count and get that many alternative wordings.
- **Instruction.** Say what should change, such as "shorter" or "say what it does".

Suggestions follow these rules:

- They are shown in the text itself, one at a time, and you flip through them, so you judge each where it will sit. The card you flip them with holds still.
- The original is one key away: held, it is on show, and let go, the version you were looking at is back.
- The one you keep becomes an ordinary pending edit, which you can still retype.
- Until you keep one or turn them all down they wait on the text, through reloads and from page to page. Closing their card loses nothing.
- Nothing changes in the code until you send.
- They are written from the surrounding page and your instruction. There is no learned voice and no voice guide.

### Batch and send

- Edits and notes collect into one batch, across every page of the app. The batch is listed by page.
- One Send button sends the batch. A retyped text whose place in the code is certain is written there at once; the rest is handed to the agent. You do not leave the browser.
- A live mode sends each change as soon as you have made it.
- You can write to the agent about the page as a whole, from the page, and read its answer there.

### Status on every element

- Each element with something unfinished on it carries one marker, which says whether it holds a text change, a note, wordings to pick from, or several of these, and how far along they are: pending, sent, being worked on, landed or could not be done.
- A marker for a change that has landed says so for a moment and then goes. Landed changes stay on the list, where they can be looked at again, reverted or cleared.
- What an agent made of a note is the person's to judge, so a note keeps its marker until they have decided. Its card is a conversation: they answer what is still off and the agent goes on from there, they resolve it, which keeps the change, or they reject it, which has the agent put the code back. Closing the card decides nothing.
- The whole editor, markers included, hides behind one small button and one key, and starts hidden.
- The marker belongs to its element: it stays on it however the page or a panel inside it scrolls.
- The page shows the new version as soon as it lands in the code.
- The tool compares the reloaded page with what you typed and flags any edit that does not match.
- When the agent could not apply an edit, the reason is shown on the element.
- Each marker has a before and after view.
- Each landed edit has a Revert, which puts the old text back the way the change was made: at once when the place is certain, through the agent otherwise.

### What the agent is doing

- A card in the corner of the page leads with where the changes stand: how many wait to be sent, are with the agent, landed, or could not be done.
- The same card shows the agent's run as it happens: which files are read and changed, what the agent says, how long it took.
- The model, and how hard it thinks, are picked on the card.
- A run can be stopped from there. What it had not finished waits on the page again.
- It is one conversation, so what you send next can refer to what came before.

### Agent connection

- The dev server starts Claude Code for what a batch leaves to the agent, without a window, in the project's folder, with the person's own login. It gives it the tools to read, search and change files, and no others.
- The tool also runs an MCP server, for a person who wants a session of their own to do the work. While such a session is listening, the dev server leaves the work to it.
- For each edit the agent receives the old text, the new text, the kind of edit, the source file and line, which part is data, and the reach.
- The instructions it ships tell the agent how to apply an edit and how to report the result for each one.

### Setup

- One dev-only plugin per project, added by one command. There is nothing else to install or connect.
- The plugin does two jobs: it records which file and line each text comes from, and it adds the editor to the page in dev mode.
- Because the editor is part of the page, it appears in every browser, including the browser panes inside agent workspaces. There is no extension and no separate window.
- Nothing is added to production builds.

## Scope of the first version

| | In |
|---|---|
| Stacks | Next.js, Vite + React |
| Content | Marketing pages, app interface |
| Where the text lives | Strings hardcoded in components, Markdown and MDX files |

## Anti-features

Ruled out in the interview:

- **No unprompted AI.** No one-click improve, no rewriting of other texts to match the one you edited, no flagging of text that reads as AI-written.
- **No learned voice.** Suggestions do not learn from your edits and do not follow a voice guide.
- **No writing of code beyond the words of a text.** The tool puts a retyped text into the file it comes from when the place is certain, and that is all it ever writes. It makes no other change to a source file, and none at all when it is in doubt.
- **No style or layout editing.** Spacing, colors and layout stay with other tools.
- **No formatting and no editing of blocks by hand.** Bold, italics, links, and deleting or adding a block were in the first working version and were taken out after trying it. Retyping changes words; the rest is asked for with a note.
- **No model of its own.** It runs the Claude Code the person already has. It has no API key, no account and no hosted service.
- **Not a paid product.**

Not in the first version:

- Text from translation files.
- Text from a CMS or a database.
- Pages without the plugin, including deployed sites.
- Emails, notifications and long-form content such as docs and blog posts.

## Success

Proposed, not yet confirmed: you do a full copy pass over a page without opening the chat or an editor, and every edit either lands as typed or says on the element why it did not.

## Assumptions to confirm

These were not asked in the interview and are written in as defaults:

- A batch spans several pages and survives a reload.
- You can keep editing while the agent works. New edits join the next batch.
- The tool never commits. Landed edits are ordinary uncommitted changes.
- No accounts and no hosted service.
- Suggestions are written by Claude Code, the same way changes are made. The tool has no model of its own and needs no API key.
- A suggestion covers one text at a time.

## Open questions

Product:

1. **A Mac app later?** The first version lives in the page, and the dev server now runs the background agent such an app would have run. A standalone app with its own window stays an option.
2. **Demand.** The existing tools have almost no users. That may mean they are weak, or that few people want this enough to install something. How this tool gets found is undecided.
3. **Native competition.** Agent workspaces may add in-place retyping to their own browsers, as Grok Build did. Source knowledge and confirmation are the parts they are least likely to copy quickly.
4. **Where direct editing ends.** Answered by the first trial: at the words. Adding, removing and restructuring are notes.
5. **Text you cannot get on screen.** Error messages, toasts and empty states are only editable when you can make them appear.
6. **Notes and instructions.** Both are a sentence attached to an element: a note asks the agent for a code change when you send, an instruction asks for new wording now. Whether they are one field or two.
7. **Suggestions for a block.** Whether variations can cover several texts together, such as a card's heading and its description.
8. **Name.** Settled: Last Word. Until 13 December it was called Better Editor, a name that an unrelated package already had on npm.

Technical questions, and how the first version answers them:

9. **How Send reaches an agent.** The dev server starts Claude Code itself, so nothing has to be open or watching. A session of the person's own waits on a tool call (`wait_for_edits`) and gets the batch the moment they send. A push channel for Claude Code wakes a session that is not waiting; it was tried with a real session, and rests on a research preview of Claude Code.
10. **How fast it is.** In trials with Claude Code on a small app, four suggested wordings arrived in three to six seconds, and a batch of two changes was in the code and on the page in about ten.
11. **How reach is computed.** A place is a text on the current page that comes from the same position in the source. Other routes are not counted.
12. **Markdown and MDX.** Rendered text is found by searching the Markdown files for its words, which gives the file, line and column. Typography a renderer adds (curled quotes, joined dashes) is evened out before comparing.
13. **Next.js server components.** They can be mapped. In development React keeps the props of server components, which is where the plugin's marks are read from.
14. **React 19.** The plugin marks every JSX element with its file, line and column itself.
15. **Other places that quote the old text**, such as tests. Still open: the agent is told to change only what the edit asks, and such places do not count toward the reach.

## What the first trial changed

On 13 December 2026 the person this is built for tried a working version on a real page. These decisions came out of it and are written into the sections above:

- **Out:** formatting inside a sentence, and deleting, adding and duplicating blocks. Editing the words turned out to be enough, and a note covers the rest.
- **Out:** showing the file and line of a text on the page. Opening it in the code editor replaces that.
- **In:** a mode of its own for pinning notes to any part of the page.
- **In:** suggested wordings shown in the text itself and stepped through, instead of a list beside it.
- **In:** one marker per element that stays on the element, and that shows a text change and a note together.
- **In:** the batch listed by page, since a copy pass covers a whole site before anything is sent.
- **Changed:** the tool had no agent of its own and needed an MCP server set up and a terminal session told to watch. Now the dev server runs Claude Code itself, and the terminal session is the option.
- **Changed:** the agent's work was only visible in its terminal. Now it is shown in the page, with a place to write to the agent and a live mode that sends each change as it is made.
- **Changed:** the editor's look. Purple accents gave way to black on white with one blue for what is selected. The bar across the bottom gave way to what design tools have: a few tools at the left edge, a card of things to do beside the text that is selected, and the conversation with the agent in a card at the bottom right, with the place to write to it always there.

## What the second trial changed

Later the same day, after a longer session with it:

- **Changed:** "every change goes through the agent" gave way. Waiting for an agent to replace one string with another, when the tool already knew the file and the place, was the slowest part of a copy pass. The tool now writes such a change itself and keeps the agent for what is not deterministic: notes, other wordings, and texts whose place is not certain. This was an anti-feature in the first spec; the rule that replaces it is that the tool writes only the words of a text, only where it is sure, and checks the file it is about to save.
- **Changed:** the editor was on the page from the start. In an app that someone works in all day it has to be invisible until wanted, the way the devtools of other libraries are: one small button, one key to show and hide everything.
- **Changed:** markers stayed on everything that had ever been changed, and so the page never looked like the app again. A marker is now for what is unfinished; a landed change says so for a moment and leaves the page clean.
- **Changed:** other wordings were lost when their card closed. They are now kept, on the text and on the list, until one is picked or all are turned down.
- **Changed:** the card led with the state of the agent ("Claude Code ready"), which is rarely what one wants to know. It now leads with the state of the changes, and how to be done with them.
- **Changed:** the tools were on the left edge, which in a real app is where the navigation is. They are now on the right edge, over the agent's card, and the editor's button steps aside for another tool's button in its corner.
- **Changed:** the key that shows and hides the editor works wherever the caret is, an app's own field included: the app this was tried in puts the caret in a field on its first page.
- **In:** picking the model, Fable included, and how hard it thinks. First as two lists side by side, then as one button that says both and opens one menu: two controls for what is one decision were one too many.
- **In:** the editor stays out of a browser that a program drives. The app this was tried in runs its end-to-end tests against the dev server and has agents take screenshots of it; neither should find a button of the editor's in the page.
- **In:** dragging the tools. No fixed place suits every app, so they go to either side edge and as far down it as the person likes. The button and the card stay in their corner.

## What the third trial changed

On 14 December 2026, after notes were used for changes of look and layout in a real app:

- **In:** a picture of the element as it was before a note was carried out, held over the element while a button is pressed. A change of look cannot be judged without what it replaced.
- **Changed:** a note was one request and one answer, and the only thing to do with the answer was "Dismiss", which said neither yes nor no. A note is now a conversation with three ways on: answer it ("even lighter"), resolve it, or reject it. A change of look is seldom right the first time, and a new note for each try lost what the tries had in common.
- **Changed:** the marker of an answered note went once its card had been opened. It now waits until the person has decided, so that looking is not deciding.
- **Ruled out:** putting the code back by the tool itself when a change is rejected. The tool writes the words of a retyped text and nothing else; it is the agent that undoes what an agent did, told what was replaced.

## What the fourth trial changed

On 25 December 2026, after a session with the Next.js demo:

- **Changed:** the card of a text's versions moved with every version, because it hung on the end of the text. The room of the longest version is now measured first, and the card keeps clear of that and stays put.
- **In:** holding a key to see the original, the same on every card. Comparing two versions with each other is flipping; comparing one with what it replaces is a glance.
- **Changed:** versions of a text and versions of an element were asked for and flipped through in two different ways. They now share one line that asks, with its count in sight, and one row of tabs.
- **Changed:** a note that asked for versions and said nothing else was dropped without a word. Asking for versions is a request of its own: it is sent, and the agent decides what they vary.
- **Changed:** an item of the list that is on another page took the person to that page and left them there, with the list closed. It is now opened on arrival, and the list stays open from page to page.
- **Changed:** a landed text left no trace on the page, which was then clean, and nobody could say any more what had been edited. It keeps a small dot, until the change is cleared.
