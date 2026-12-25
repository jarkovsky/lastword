#!/usr/bin/env node
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { packageVersion } from './version.js';

const HELP = `lastword: edit the copy on your running page and hand the changes to your coding agent.

Usage
  lastword setup            Add Last Word to this project's Vite or Next.js config.
                            The dev server then runs Claude Code for what you send from
                            the page: there is nothing else to connect.
  lastword status           Show the running dev servers, their agent, and the edits that
                            are waiting.
  lastword mcp              Run the agent bridge. Your agent's app starts this; you don't.

Options
  setup --mcp               Also connect an agent session of your own (writes .mcp.json).
                            While it listens, what you send goes to it.
  setup --channel           The same, and edits wake an idle Claude Code session (experimental).
  setup --agent-dir <dir>   Where your agent is started, if not the root of the git repository.
  --root <dir>              The project folder, if not the current one.
  --help, --version
`;

const print = (text: string): void => void process.stdout.write(text);

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      root: { type: 'string' },
      'agent-dir': { type: 'string' },
      mcp: { type: 'boolean', default: false },
      channel: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  const [command] = positionals;
  const root = resolve(values.root ?? process.cwd());
  if (values.version) return print(`${packageVersion() ?? '0.0.0'}\n`);
  if (values.help) return print(HELP);
  // Each command loads only what it needs: the bridge starts with every session of an agent.
  switch (command) {
    case 'setup': {
      const { setup } = await import('./commands/setup.js');
      const agentDir = values['agent-dir'];
      return setup({ root, agentDir: agentDir && resolve(agentDir), mcp: values.mcp, channel: values.channel });
    }
    case 'status': {
      const { status } = await import('./commands/status.js');
      return status(root);
    }
    case 'mcp': {
      const { runBridge } = await import('./mcp/server.js');
      return runBridge({ root: resolve(values.root ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd()), channel: values.channel });
    }
    default:
      print(HELP);
      if (command && command !== 'help') process.exitCode = 1;
  }
}

// Whoever was reading the output has stopped, as `| head` does: there is nobody left to tell.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') process.exit(0);
});

main().catch((error: Error) => {
  process.stderr.write(`lastword: ${error.message}\n`);
  process.exit(1);
});
