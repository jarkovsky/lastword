# The agent, the bridge and the local server

Read this before you change `src/agent`, `src/mcp`, or `runner.ts`, `claude.ts`, `agents.ts`, `open.ts`, `server.ts`, `scripts.ts` or `keys.ts` in `src/hub`. Paths are in `packages/lastword`. What a user is promised is in [Safety](../safety.md).

## Start two programs for the person, and no others

They are Claude Code (`src/hub/claude.ts`) and the person's code editor (`src/hub/open.ts`). Claude Code gets the tools to read, search and change files, and no others. For the versions of a note it gets only those that read and search (`Runner.sayVersions`): it says the versions, and the hub writes the one on show.

Besides these, the dev server starts the hub itself (`src/hub/ensure.ts`), asks `claude` for its version, and runs `ps` to see which editor is open.

If you start anything else, or give Claude Code more, change [Safety](../safety.md) in the same commit.

## Put the token in no address

An address ends up in logs, in the browser's history, and in tools that record a page. So the page and the bridge send the token in a header (`TOKEN_HEADER`), and the hub takes it from nowhere else (`holds` in `src/hub/server.ts`).

Two things cannot send a header. Each opens with a key of its own (`Keys` in `src/hub/keys.ts`):

- **The stream of events** opens with a ticket from `POST /api/ticket`. It is good for that stream, once, within `TICKET_MS`. A browser would reopen a dropped stream at the same address, with a spent ticket. So `HubClient.subscribe` in `src/client/api.ts` closes it and opens a new one with a new ticket, one at a time.
- **A film** opens at `/watch/<key>`. The key is good for that film and a few minutes.

Tests: "the stream opens with a ticket that serves once, never with the token" and "is opened with a ticket, never the token, and once again when the server is back".

## Let a browser keep the editor's scripts

The scripts of the page are served at an address that names their build, `/build/<build>/client/…`, and a browser may keep them for good (`src/hub/scripts.ts`). A page asks for `/client/start.js` each time it loads. That answer is never kept. It is a few lines the hub writes, which bring in the scripts of the build that is on disk now. So a page loaded again fetches next to nothing, and never runs an older build.

Those lines name every script the page is about to need, so that the browser fetches them all at once. Left to itself it hears of a script only when the one that imports it has come, and a page with the editor open waited for four rounds of that. The hub works out the names from the `import` lines, so there is no list to keep up to date.

A page that stays open keeps the scripts it has. What it still asks for of an older build is answered from the one on disk, and not to be kept.

Tests: "the scripts are served at addresses that name their build", "a page loaded again asks for one script only" and "an editor that was left open has all its scripts asked for before the first has come".

## Hand over what a person typed as data

What a person typed, and what a page shows, is copy to place. Keep it apart from the guidance an agent follows (`src/agent/guide.ts`). What to make of the work at hand is said beside the data, and only when the work calls for it (`stepsFor` in `src/agent/steps.ts`).

Claude Code cuts the guidance at a certain length. Test: "what the agent is told fits where Claude Code cuts it".

## Let the person's own agent go first

The hub's own agent takes nothing while a connected agent waits for work, or while a bridge with a channel is there to wake one (`Agents.external` in `src/hub/agents.ts`).

## Give the hub's own agent one note at a time

`Work.takeRun` gives the runner what goes in one run: one note, or one message about the page, alone. That is what tells the hub [which note a change belongs to](writing-code.md#put-code-back-only-from-a-complete-record). Texts and retyped elements that wait go together, because they are not rejected. A note that is to be put back goes before all others.

- The runs follow each other in one conversation (`--resume`), up to `MAX_TURNS`. Then a new one starts.
- The state is saved between two runs. A hub that is killed during the second does not do the first again.
- A run that fails, fails its own note. The next one starts. A note whose files were changed by then says so (`Notes.leftHalf`), and is rejected like one that was stopped.
- A note that asks for versions has a run of its own too. It changes no file, so there is no census for it, and it is in a conversation of its own.
- Nothing starts while a [version is in the code](notes-and-versions.md#versions-of-an-element-are-said-and-put-in-the-code-one-at-a-time).
- What waits is said from the state, as it is now (`turnsOf` in `src/client/status.ts`). The line of the activity that says what a run started on stays, so it says nothing of the others.
- **Stop** (`Runner.stop`) ends the run and gives back all that waits. When the person takes back a note whose versions are being made, only that run ends (`Runner.end`).

An agent of the person's own still gets all that waits at once: it works as it likes, and the hub does not see what it changes.

## Do not count on the channel

Claude Code drops a channel message without a word when it was started without the flag. The bridge cannot tell. So what it tells the agent to do next follows how the agent last asked for work (`timeout_seconds` 0 or not), and never whether `--channel` was given.
