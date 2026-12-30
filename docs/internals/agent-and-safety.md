# The agent, the bridge and the local server

Read this before you change `src/agent`, `src/mcp`, or `runner.ts`, `claude.ts`, `agents.ts`, `open.ts`, `server.ts`, `origins.ts`, `scripts.ts` or `keys.ts` in `src/hub`. Paths are in `packages/lastword`. What a user is promised is in [Safety](../safety.md).

## Start two programs for the person, and no others

They are Claude Code (`src/hub/claude.ts`) and the person's code editor (`src/hub/open.ts`). Claude Code gets the tools to read, search and change files, and no others. For the versions of a note it gets only those that read and search (`Runner.sayVersions`): it says the versions, and the hub writes the one on show.

Every run gets rules that refuse it the files that may hold secrets (`refusedToClaude` in `src/hub/secrets.ts`, passed with `--settings`): in the project, below the home folder, and the folders there that hold keys and logins. Claude Code applies a rule for reading to its searches as well, and a rule for changing to writing. The rules name files in Claude Code's way, so the list is written twice in that file, and a test holds the two together. A rule knows no exception, so `.env.example` is refused too. A rule that fits the name of a folder closes all that is in it, so the list holds no name that an app gives a folder. Every run also names its permission mode. Left to the person's own default, a mode that asks nothing lets a run read any file of the machine.

Besides these, the dev server starts the hub itself (`src/hub/ensure.ts`), asks `claude` for its version, and runs `ps` to see which editor is open.

If you start anything else, or give Claude Code more, change [Safety](../safety.md) in the same commit.

## Put the token in no address

An address ends up in logs, in the browser's history, and in tools that record a page. So the page and the bridge send the token in a header (`TOKEN_HEADER`), and the hub takes it from nowhere else (`holds` in `src/hub/server.ts`).

Two things cannot send a header. Each opens with a key of its own (`Keys` in `src/hub/keys.ts`):

- **The stream of events** opens with a ticket from `POST /api/ticket`. It is good for that stream, once, within `TICKET_MS`. A browser would reopen a dropped stream at the same address, with a spent ticket. So `HubClient.subscribe` in `src/client/api.ts` closes it and opens a new one with a new ticket, one at a time.
- **A film** opens at `/watch/<key>`. The key is good for that film and a few minutes.

Tests: "the stream opens with a ticket that serves once, never with the token" and "is opened with a ticket, never the token, and once again when the server is back".

## Answer a page only when this machine serves it

Every page the dev server serves holds the token. So whoever can load one has it: anyone on the network, once the dev server is open to it. They cannot reach `127.0.0.1` here. A page of theirs can, when it is opened in the browser here. So the token alone opens nothing to a page.

A browser says in `Origin` which site a page is from. A request that carries it is refused unless this machine serves that site (`Origins` in `src/hub/origins.ts`): under `localhost`, a loopback address, an address of one of the machine's own network interfaces, or a host that a dev server named. The port does not matter. The check comes right after the one of `Host` in `src/hub/server.ts`, before the preflight and before the routes that are open without the token. Only a site that is answered gets CORS headers.

A request without `Origin` is answered as before. The bridge, the dev server's plugin and a recording in a `<video>` send none. A browser cannot leave it out of what a page of another site needs to use the token: a `fetch` with a header of its own, a module script, an `EventSource`.

The hosts are those of the `origins` option, and those the dev server's own config allows: `server.allowedHosts` in Vite, `allowedDevOrigins` in Next.js. A dev server hands them over both ways it meets a hub: as `--origins` to one it starts (`hubArguments`), and with `POST /api/parent` to one that runs (`dependOn`). The hub keeps them all. It takes only what is written as the name of a host, with `*.` or `.` before it for every host below, and drops the rest.

A page cannot read the refusal, so the script that loads the editor says it in the console (`NOT_LOADED` in `src/inject.ts`). The line is the same in every run: Next.js keeps the compiled layout.

The rule does not keep out a script that runs in the app's own page, or another user of the machine. [Safety](../safety.md#the-local-server) says so. Change both together.

Tests: "a page is answered only when this machine serves it, whatever token it holds", "a page opened under an address of this machine is answered, for as long as the machine has that address", "a page opened under a name of its own is answered when a dev server has named its host", "a dev server names the hosts its app is opened under, to the hub it starts and to one it joins", "the hosts Vite serves the app under are named to the hub, with those the plugin was given", "the hosts Next.js lets load the dev server are named to the hub, with those the wrapper was given" and "a page that the editor did not come to says why in its console, once". In a real browser: "a page that this machine serves gets the editor, and one under a name nobody gave gets none and is told why".

## Take from the hub file only what a hub writes

`.lastword/hub.json` lies in the project, and is read as it lies there.

- A hub that starts again keeps the token and the port of the file only when each reads as one a hub wrote (`wellFormed` in `src/hub/main.ts`). No token at all is never the right one (`holds` in `src/hub/server.ts`).
- The bridge takes a hub file only for the folder it lies in (`namedHubs` in `src/mcp/hubs.ts`). It looks in the folders above the project too, where someone else may be able to write.

Tests: "a hub file that does not read as one a hub wrote gives a hub with a token of its own, on this machine", "no token is never the right one, whatever the token of the hub is" and "the bridge takes a hub file only for the folder it lies in".

## Let a browser keep the editor's scripts

The scripts of the page are served at an address that names their build, `/build/<build>/client/…`, and a browser may keep them for good (`src/hub/scripts.ts`). A page asks for `/client/start.js` each time it loads. That answer is never kept. It is a few lines the hub writes, which bring in the scripts of the build that is on disk now. So a page loaded again fetches next to nothing, and never runs an older build.

Those lines name every script the page is about to need, so that the browser fetches them all at once. Left to itself it hears of a script only when the one that imports it has come, and a page with the editor open waited for four rounds of that. The hub works out the names from the `import` lines, so there is no list to keep up to date.

A page that stays open keeps the scripts it has. What it still asks for of an older build is answered from the one on disk, and not to be kept.

Tests: "the scripts are served at addresses that name their build", "a page loaded again asks for one script only" and "an editor that was left open has all its scripts asked for before the first has come".

## Hand over what a person typed as data

What a person typed, and what a page shows, is copy to place. Keep it apart from the guidance an agent follows (`src/agent/guide.ts`). What to make of the work at hand is said beside the data, and only when the work calls for it (`stepsFor` in `src/agent/steps.ts`).

Claude Code cuts the guidance at a certain length. Test: "what the agent is told fits where Claude Code cuts it".

The files handed over with a note are picked by the stamps the page sent (`handedCode` in `src/hub/handed.ts`). A stamp can name any path. So a file is handed over only when it could be written: inside the project, in no folder that is never written in, reached through no link. Test: "a stamp that leads out of the project, or through a link, hands no file over".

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
