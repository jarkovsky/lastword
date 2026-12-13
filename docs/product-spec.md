# Better Editor: product spec

Working title. Draft from a product interview on 12 December 2026.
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

This product knows where every text comes from before you send. Everything that sets it apart follows from that: it can show how far an edit reaches, lock the part of a text that is data, confirm that each edit landed, and offer real editing instead of plain-text swaps.

## Principles

1. **You decide the words.** The tool proposes wording only when you ask, and nothing it proposes reaches the code until you pick it and send.
2. **You watch the page, not the chat.** Everything you need to know about an edit is shown on the element you edited.
3. **Any agent.** It connects to the agent you already run and has none of its own.
4. **Every change goes through the agent.** The tool never writes source files.
5. **It teaches the agent.** It ships its own instructions, so any agent that connects does the job properly.
6. **Free and open source, built to the standard of a paid product.**

## Core features

### Editing on the page

With the project running in dev mode, every text on the page is editable in place. Four kinds of edit are supported, and all four are required for the first version:

- **Retype** text that is already there.
- **Delete** a block: a paragraph, a bullet, a card, a section.
- **Add** a block: a new paragraph, one more bullet, a copy of an item with different text.
- **Format** inside a sentence: bold, italics, turning words into a link, changing where a link goes.

Two rules cover text that is not a simple string in one place:

- **Text that mixes in data.** In "Welcome back, Sam" or "3 projects", only the fixed part is editable. The data part is visibly locked.
- **Shared text.** When the text you edit also renders elsewhere, the element shows the reach before you send ("also changes 8 other places"). Sending changes all of them. You can back out.

You can also pin a plain note to any element, for a change that is not a copy edit. Notes travel in the same batch.

### Suggestions on request

Select a text and the tool can propose wording for it. There are two ways to ask:

- **See variations.** Choose a count and get that many alternative wordings.
- **Instruction.** Say what should change, such as "shorter" or "say what it does".

Suggestions follow these rules:

- They are previewed in place on the page, so you judge them where they will sit.
- The one you keep becomes an ordinary pending edit, which you can still retype.
- Nothing changes in the code until you send.
- They are written from the surrounding page and your instruction. There is no learned voice and no voice guide.

### Batch and send

- Edits and notes collect into one batch.
- One Send button hands the batch to the agent session already open on the project. You do not switch to the chat.

### Status on every element

- Each edited element carries a small indicator: pending, then sent, then landed or could not apply.
- The page shows the new version as soon as it lands in the code.
- The tool compares the reloaded page with what you typed and flags any edit that does not match.
- When the agent could not apply an edit, the reason is shown on the element.
- Each indicator has a before and after view.
- Each landed edit has a Revert, which sends the old text back through the agent like any other edit.

### Agent connection

- The tool runs an MCP server. Any agent that speaks MCP can connect.
- For each edit the agent receives the old text, the new text, the kind of edit, the source file and line, which part is data, and the reach.
- The instructions it ships tell the agent how to apply an edit and how to report the result for each one.

### Setup

- One dev-only plugin per project, which the agent can install.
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
- **No direct writes.** The tool does not edit source files itself, even for a plain string.
- **No style or layout editing.** Spacing, colors and layout stay with other tools.
- **No coding agent of its own.**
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
- Suggestions are written by the connected agent. The tool has no model of its own and needs no API key.
- A suggestion covers one text at a time.

## Open questions

Product:

1. **A Mac app later?** The first version lives in the page. A standalone app with its own window, which could run a background agent instead of using the open session, stays an option. The in-page core is needed either way.
2. **Demand.** The existing tools have almost no users. That may mean they are weak, or that few people want this enough to install something. How this tool gets found is undecided.
3. **Native competition.** Agent workspaces may add in-place retyping to their own browsers, as Grok Build did. Source knowledge and confirmation are the parts they are least likely to copy quickly.
4. **Where direct editing ends.** How much adding and restructuring can be done by hand on the page before it is better expressed as a note.
5. **Text you cannot get on screen.** Error messages, toasts and empty states are only editable when you can make them appear.
6. **Notes and instructions.** Both are a sentence attached to an element: a note asks the agent for a code change when you send, an instruction asks for new wording now. Whether they are one field or two.
7. **Suggestions for a block.** Whether variations can cover several texts together, such as a card's heading and its description.
8. **Name.**

Technical questions, and how the first version answers them:

9. **How Send reaches an open session.** The agent waits on a tool call (`wait_for_edits`) and gets the batch the moment you send. A push channel for Claude Code wakes a session that is not waiting; it was tried with a real session, and rests on a research preview of Claude Code.
10. **How fast suggestions are.** They are written by the connected agent, so they need an agent that is watching. In a trial with Claude Code, four options arrived in about three seconds.
11. **How reach is computed.** A place is a text on the current page that comes from the same position in the source. Other routes are not counted.
12. **Markdown and MDX.** Rendered text is found by searching the Markdown files for its words, which gives the file, line and column. Typography a renderer adds (curled quotes, joined dashes) is evened out before comparing.
13. **Next.js server components.** They can be mapped. In development React keeps the props of server components, which is where the plugin's marks are read from.
14. **React 19.** The plugin marks every JSX element with its file, line and column itself.
15. **Other places that quote the old text**, such as tests. Still open: the agent is told to change only what the edit asks, and such places do not count toward the reach.
