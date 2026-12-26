# Decisions

What Last Word is meant to be, what was ruled out, and why.

## The problem

A coding agent writes the first draft of a page, text included. Rewriting that text through chat is slow. You have to say which text you mean. You cannot judge wording in a chat box. And every small change is a prompt, a wait and a check.

Last Word lets you change the text where you read it. The agent writes the first draft, and you get the last word.

## Principles

1. **You decide the words.** Last Word proposes wording only when you ask. Nothing it proposes reaches your code until you pick it and send it.
2. **You watch the page, not the chat.** Everything you need to know about a change is shown on the element you changed.
3. **What is certain is done at once. What needs judgement goes to the agent.** Waiting for an agent to replace one string with another is the slowest part of editing copy.
4. **When in doubt, write nothing.** A wrong write costs more trust than a slow one.
5. **Nothing to connect.** The dev server runs the Claude Code you already have.
6. **Out of the way until called.** It lives in someone else's app. Until you ask for it, it shows one small button and changes nothing else.

## What sets it apart

Other tools let you retype a page and hand the old and the new text to an agent, which then searches for it. Last Word knows where a text comes from before you send it. That is why it can write the change itself, lock the part of a text that is data, say how many places will change, open the right line in your editor, and check that the change arrived.

## Ruled out

**Suggestions nobody asked for.** No "improve this", no rewriting of nearby texts to match, no warnings that a text sounds like AI.

**A learned voice.** Versions are written from the page and your instruction. They do not learn from your edits.

**Formatting and moving blocks by hand.** Bold, links, and adding or removing a block were in the first version and were taken out. Retyping words covers most of the need, and a note covers the rest.

**Style and layout controls.** There are no sliders for spacing or colour. Ask for those with a note.

**A model of its own.** Last Word has no API key, no account and no hosted service.

**A browser extension.** The editor is part of the page, so it works in every browser that opens your dev server, including those inside other tools.

**Showing the file name on the page.** One click opens the line in your code editor instead.

**Commits.** What lands is an uncommitted change like any other.

**More packages in your lockfile.** Last Word brings two: a parser and a text patcher. It speaks the few MCP messages it needs itself, because the official SDK brings a web server along.

## Changed along the way

**Every change went through the agent.** Now a retyped text is written directly when its place is certain.

**The person had to connect an agent.** Now the dev server starts Claude Code, and connecting your own session is the option.

**Putting code back was the agent's job alone.** Now Last Word does it from exact copies of the files, and leaves what was changed for anything else. An agent that undoes its own work from memory may leave something behind.

**Notes sent together went to the agent in one run.** That took a little less time for the last of them. But no change belonged to a note, so rejecting one meant another run of the agent, and nothing could be looked at before all were done. Now each note has a run of its own.

**A note was one request with one answer.** A change of look is seldom right the first time. So a note is a conversation, and it ends when you resolve or reject it.

**Markers stayed on everything that was changed.** The page then never looked like the app again. Now a marker is for what is unfinished, and a landed text keeps only a dot.

**Closing a card lost the versions.** Now they wait until you choose.

**Changes landed on the agent's word.** Now the page must show a new text before the change counts as proved.

## Not covered

- Text from translation files, a CMS or a database.
- Deployed sites, and any page without the plugin.
- Frameworks other than React.
- Several people working on the same pending changes.

## Open questions

- **Text you cannot get on screen.** Error messages and empty states can be edited only while they show.
- **Copies of a text elsewhere.** When a text changes, a test that quotes the old words fails. Last Word does not look for these.
- **Versions of several texts at once**, such as a card's heading together with its description. A note can ask for them; **Ask for versions** on a text cannot.
