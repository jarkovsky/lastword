# Security

## Report a problem

Please report it privately: open the [Security tab](https://github.com/jarkovsky/lastword/security) of this repository and choose **Report a vulnerability**. Do not open a public issue.

Say what you did, what happened, and which version you used. A small project that shows the problem helps most.

Only the latest version gets fixes.

## What runs where

Last Word is a development tool. Everything runs on the machine of the person who starts the dev server:

- a local server, on `127.0.0.1` only, behind a secret token;
- Claude Code, with tools to read, search and change files and no others;
- the person's code editor, when they open a line in it.

There is no hosted service. A production build contains nothing of Last Word.

[Safety](docs/safety.md) describes each part, and what it may read and write.

## What counts

Reports about these are especially welcome:

- a web page, or another user of the machine, that can reach the local server's data or make it act;
- a write outside the project, or to a file that may hold secrets;
- text on a page that makes the agent do something the person did not ask for;
- anything of Last Word in a production build.
