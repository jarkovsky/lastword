#!/usr/bin/env node
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { packageVersion } from './version.js';

const HELP = `lastword: edit your React app right in the browser.

Usage
  lastword setup            Add Last Word to your Vite or Next.js config
  lastword status           Show the running dev servers and what waits to be done
  lastword mcp              The bridge to an agent of your own. The agent starts it, not you

Options
  setup --mcp               Also connect an agent session of your own (writes .mcp.json)
  setup --channel           The same, and what you send wakes it when idle (experimental)
  setup --agent-dir <dir>   Where your agent is started, if not the root of the repository
  --root <dir>              The folder of your app, if not this one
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
