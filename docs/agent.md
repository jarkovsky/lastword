# The agent

Some changes need thought: a note, a request for versions, or a text whose place in the code is not certain. Those go to a coding agent.

## Claude Code, started for you

When you press **Send**, the dev server starts the [Claude Code](https://code.claude.com) you already have, in your project's folder. It uses your login and your plan or API billing. Until you send something that needs it, it does not run.

The agent's card shows what it reads, what it changes and what it says. Click **Agent** to see the whole conversation. What you send next continues it, so "make that shorter again" works.

- **One note at a time.** Notes you send together are done one after another, in the same conversation. Each is ready to look at as soon as it is done, while the agent goes on with the next. The card names the one it is on, and says how many wait. The conversation names those too, as they come and go. Texts that need the agent go together. This is what lets Last Word [take one note back](what-it-writes.md#putting-a-note-back) without the others.
- **Stop** stops the one it is on and gives back all that wait: they are on the page again, not sent.
- **Take back**, on a change that waits, takes only that one from the agent. It is never started.
- **When the agent breaks off** half way through a note, or gives up on it, the next one starts. If it had changed the code by then, the note names the files, and you can reject it.
- The button under the message box picks the **model** and the **effort**. Both hold from the next run on.

Claude Code gets five tools: read, search by name, search by content, change and create files. It cannot run commands, and it is refused files that may hold secrets, such as `.env`. [Safety](safety.md) has the details.

## Use your own session

You may prefer the Claude Code session you have open, with its context and its approvals. Connect it:

```sh
npx the-last-word setup --mcp
```

This adds Last Word to `.mcp.json` in the root of your repository. Then:

1. Restart Claude Code, and choose **Use this MCP server** when it asks about `lastword`.
2. Tell it: **"Watch for Last Word edits."**

While it listens, what you send goes to it, and the dev server starts nothing. To have only your own session do the work, also set [`agent: false`](configuration.md).

Good to know:

- Claude Code asks before it uses each tool for the first time. Allow `wait_for_edits` and `report_edits` for good, or it stops at a prompt while it should be listening.
- It asks before it changes a file, unless you told it to accept edits. The page says "Agent connected" meanwhile.
- Last Word cannot put back what your own session wrote. When you reject a note, that session does it.

### Another agent

Any agent that can start an MCP server over stdio can connect:

```json
{
  "mcpServers": {
    "lastword": {
      "command": "node",
      "args": ["./node_modules/the-last-word/dist/cli.js", "mcp"]
    }
  }
}
```

It gets three tools, `wait_for_edits`, `report_edits` and `submit_variations`, and instructions on how to do the job. One agent at the root of a monorepo serves every app in it.

### Wake an idle session

This is experimental. It uses channels, a research preview of Claude Code.

```sh
npx the-last-word setup --channel
claude --dangerously-load-development-channels server:lastword
```

What you send then wakes the session, without asking it to watch. It was tried with Claude Code 2.1.346.
