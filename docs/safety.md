# Safety

Last Word runs a small server on your machine, writes to your source files, and starts a coding agent. This page says exactly what each of them may do.

## Development only

The plugin works in the dev server and nowhere else. A production build contains nothing of Last Word. It also stays out of Vitest and Storybook, and out of browsers that a program drives, such as your end-to-end tests.

## The local server

The dev server starts a second process, the hub. It listens on `127.0.0.1` only, and answers only requests addressed to this machine. It sends nothing to the internet.

Whatever it holds of your project is behind a secret token. The page sends the token in a header and never in an address, because addresses end up in logs and in your browser's history. Two things cannot carry a header: the stream of updates and a recording you watch. Each opens with a key of its own that soon expires.

## What it writes

Only what [What Last Word writes](what-it-writes.md) describes, only inside your project, and never into a file that may hold secrets. It never commits.

**The version you look at is in your files**, and never more than one. What your code was is on disk before the version goes in, so it comes back also when the dev server is killed. Someone who commits meanwhile commits that version. See [While a version is on show](versions.md#while-a-version-is-on-show). The agent that makes versions gets no tool that writes a file or runs a command.

## What it starts

- **Claude Code**, when you send something that needs it. It can read, search and change files. It cannot run commands, browse the web, or use your other MCP servers. It changes files without asking, since you asked by pressing **Send**. Your own Claude Code settings and permission rules still apply.
- **Your code editor**, when you open a place in the code. Only files inside your project can be opened.

To find out which editor is open, it lists your running programs with `ps`. It asks `claude` for its version once at the start.

To approve every change by hand, use [your own session](agents.md#use-your-own-session) with `agent: false` and `direct: false`.

## What the agent is told

The text you type is handed over as words to place, marked as data and not as an instruction. The same goes for whatever the page shows. A note is a request, and the agent is told to carry it out as a change to the project's code and nothing else.

What the agent reads goes where your agent sends it, as with any use of it.

## What it keeps

Everything is in `.lastword/` in your project. Only your user can read that folder, and git ignores it.

| | |
|---|---|
| `state.json` | Your changes, your notes with what was said about them, and versions you have not picked from |
| `settings.json` | The model and the effort you picked |
| `hub.json`, `hub.log` | The server's port and token, and its log |
| `files/` | Copies of the files that were changed since your oldest open note, as they were after each change |
| `wrote/` | For a note: the pieces Claude Code replaced. For its versions: what the agent said each one changes |
| `live.json` | While a version is in your code: copies of the files it changed, as they were and as they are |
| `looks/` | How an element looked before a note: its HTML and styles, with the data that was in it |
| `clips/` | Clips you recorded for a note |

What is kept for a note is deleted when you resolve or reject it. A copy of a file stays while an older note that is still open needs it. Of a file that may hold secrets no copy is kept, only the pieces the agent replaced in it.

You can delete the folder when the dev server is not running. Changes you have not sent, and the copies used to put a note back, go with it.

## Clips

Last Word records nothing until you press **Clip** and your browser asks you to share the tab. It records that tab only, without sound, for ten seconds at most.

The pictures show whatever was on your screen, data included. They go to the agent with your note, and nowhere else.
