# Contributing

Bug reports, fixes and ideas are welcome. For a larger change, open an issue first, so that we agree on it before you write it. [Decisions](docs/decisions.md) says what was already ruled out.

## Set up

You need Node.js 22.18 or newer in the 22 line, or 24.11 and newer, and pnpm.

```sh
git clone https://github.com/jarkovsky/lastword.git
cd lastword
pnpm install
pnpm build
```

## Run

```sh
cd examples/vite-demo    # or examples/next-demo
pnpm dev
```

The demos are full of copy that asks to be changed. What you send is carried out in the demo's own source files, by your real Claude Code when an agent is needed. Put them back with `git checkout .` in the demo's folder.

To run a demo without Claude Code, use `LASTWORD_AGENT=off pnpm dev`.

[AGENTS.md](AGENTS.md#after-a-change) says what to restart after a change.

## Test

```sh
pnpm test            # unit tests, about a minute
pnpm test:browser    # both demos in a real browser
```

The browser tests need a Chromium. An installed Chrome will do, or fetch the one they are pinned to:

```sh
pnpm --filter the-last-word exec playwright-core install --no-shell chromium
```

Without a browser they are skipped. With `LASTWORD_REQUIRE_BROWSER=1` they fail instead.

A demo you are running can stay up: each test file starts its own copy, in the git-ignored `.demos`.

No test starts the real Claude Code or a real code editor. Please keep it that way.

On a pull request that changes only `docs/` and the Markdown files next to this one, GitHub runs the unit tests alone. `main` and a release always get every test.

## Read before you change

[AGENTS.md](AGENTS.md) is for people as much as for agents. It has the map of the folders, the rules that always hold, and a table that says which page to read before you change what.

## Send a pull request

- **One thing in each pull request.** A fix and a refactoring are two.
- **A test for every bug.** It fails before the fix and passes after.
- **A real browser for anything in the editor.** Try both demos, and add a browser test for what only real input shows.
- **Docs in the same pull request.** If a user would notice the change, add a line to [CHANGELOG.md](CHANGELOG.md) under "Unreleased", at the top. Add that heading when the last version is there.
- **A plain description.** Say what was wrong, what you did, and how you checked it. A screenshot helps for anything you can see.

Keep comments for the why, in a line or two.

## Release

For maintainers. Write what changed under "Unreleased" in [CHANGELOG.md](CHANGELOG.md), merge it, and then on `main`:

```sh
node packages/lastword/scripts/release.js 1.2.3
git push --follow-tags
```

The first command dates the changelog, sets the version, commits and tags. The tag starts [a workflow](.github/workflows/release.yml) that runs every test, publishes to npm, and writes the release on GitHub.

A release tag is never moved or deleted. If the workflow failed for a reason that is not in the code, run it again. Otherwise fix the code and release the next number.

npm trusts that workflow, so there is no token to keep. It trusts only a run in the `npm` environment, which GitHub gives to `v*` tags alone. The trust is set up once, by an owner of the package, right before the first release that uses it. npm drops it when nothing is published within two days.

```sh
npm trust github the-last-word --file release.yml --repo jarkovsky/lastword --environment npm --allow-publish
```

Which number: the last one for fixes, the middle one for anything new. Until 1.0, the middle one also for a change that breaks something.
