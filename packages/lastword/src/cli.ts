#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { hubUrl } from './hub/ensure.js';
import type { HubState } from './shared/protocol.js';

const HELP = `lastword: edit the copy on your running page and hand the changes to your coding agent.

Usage
  lastword setup     Add Last Word to this project's Vite or Next.js config.
                          The dev server then runs Claude Code for what you send from
                          the page: there is nothing else to connect.
  lastword status    Show the running dev servers, their agent, and the edits that
                          are waiting.
  lastword mcp       Run the agent bridge. Your agent's app starts this; you don't.

Options
  setup --mcp             Also connect an agent session of your own (writes .mcp.json).
                          While it listens, what you send goes to it.
  setup --channel         The same, and edits wake an idle Claude Code session (experimental).
  setup --agent-dir <dir> Where your agent is started, if not the root of the git repository.
  setup --no-config       Leave the Vite or Next.js config alone.
  --root <dir>            The project folder, if not the current one.
  --help, --version
`;

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

const flag = (name: string): boolean => process.argv.includes(`--${name}`);

function manifestVersion(): string {
  try {
    return (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
  } catch {
    return '0.0.0';
  }
}

function gitRoot(dir: string): string | null {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

const shown = (from: string, to: string): string => relative(from, to).split(sep).join('/') || '.';

/**
 * The command that starts the bridge, written so it works for everyone who clones the project.
 * Null when the package is not installed in the project: a command that fetched it by name
 * would run whatever a registry holds under that name.
 */
function bridgeCommand(project: string, agentDir: string, channel: boolean): { command: string; args: string[] } | null {
  const extra = channel ? ['--channel'] : [];
  for (let dir = project; ; dir = dirname(dir)) {
    const script = join(dir, 'node_modules', 'lastword', 'dist', 'cli.js');
    if (existsSync(script)) {
      return { command: 'node', args: [`./${shown(agentDir, script)}`, 'mcp', ...extra] };
    }
    if (dir === agentDir || dir === dirname(dir)) break;
  }
  return null;
}

const NEW_NEXT_CONFIG = `import { withLastWord } from 'lastword/next';

export default withLastWord({});
`;

/** Whether the project's package.json lists Next.js. */
function usesNext(project: string): boolean {
  try {
    const manifest = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
    return Boolean(manifest.dependencies?.next ?? manifest.devDependencies?.next);
  } catch {
    return false;
  }
}

/** Whether Last Word can be loaded from the project: the config that setup writes imports it. */
function installed(project: string): boolean {
  for (let dir = project; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'node_modules', 'lastword', 'package.json'))) return true;
    if (dir === dirname(dir)) return false;
  }
}

async function setup(): Promise<void> {
  const project = resolve(option('root') ?? process.cwd());
  const agentDir = resolve(option('agent-dir') ?? gitRoot(project) ?? project);
  const say = (line: string): void => void process.stdout.write(`${line}\n`);
  const steps: string[] = [];

  // 0. The package itself: the config below imports it. Installing is left to the person,
  // who knows where their copy comes from; nothing is fetched from a registry here.
  if (!installed(project)) {
    say('Last Word is not installed in this project yet.');
    steps.push('Add Last Word to the dev dependencies of this project, then run this again.');
  }

  // 1. The dev server's config.
  const configs: [string, 'vite' | 'next'][] = [
    ...['ts', 'mts', 'js', 'mjs'].map((ext): [string, 'vite'] => [`vite.config.${ext}`, 'vite']),
    ...['ts', 'mts', 'js', 'mjs'].map((ext): [string, 'next'] => [`next.config.${ext}`, 'next']),
  ];
  const found = configs.find(([name]) => existsSync(join(project, name)));
  const byHand = {
    vite: "  import lastWord from 'lastword/vite';\n  // and in defineConfig:\n  plugins: [lastWord(), react()],",
    next: "  import { withLastWord } from 'lastword/next';\n  // and at the end:\n  export default withLastWord(nextConfig);",
  };
  if (!found && usesNext(project) && !flag('no-config')) {
    // A Next.js app runs fine without a config file, so there may be none to add to.
    writeFileSync(join(project, 'next.config.mjs'), NEW_NEXT_CONFIG);
    say('Created next.config.mjs with Last Word in it.');
  } else if (!found) {
    say(`No vite.config or next.config found in ${project}.`);
    say('Run this in the folder of your app, or pass --root <dir>. Last Word works with Vite + React and with Next.js.');
    steps.push('Add the plugin to your dev server config (see the README).');
  } else if (flag('no-config')) {
    say(`Left ${found[0]} alone.`);
  } else {
    const [name, kind] = found;
    const file = join(project, name);
    const { addToNextConfig, addToViteConfig } = await import('./setup/config.js');
    const change = (kind === 'vite' ? addToViteConfig : addToNextConfig)(readFileSync(file, 'utf8'), name);
    if (change.status === 'changed') {
      writeFileSync(file, change.code);
      say(`Added Last Word to ${name}.`);
    } else if (change.status === 'present') {
      say(`${name} already has Last Word.`);
    } else {
      say(`Could not add Last Word to ${name} safely. Add these lines yourself:\n${byHand[kind]}`);
      steps.push(`Add the plugin to ${name} (the lines above).`);
    }
  }

  // 2. The agent. The dev server runs Claude Code by itself; a session of the person's own is theirs to ask for.
  const mcpFile = join(agentDir, '.mcp.json');
  const own = flag('mcp') || flag('channel');
  let config: { mcpServers?: Record<string, unknown> } = {};
  if (!own) {
    steps.push('Start your dev server and open the app. The round button in its bottom right corner, or Alt+L (Option+L on a Mac), shows the editor and hides it again. "Edit text" (Alt+E) retypes any text; "Note" (Alt+N) pins a request to anything.');
    steps.push('Press Send. The dev server runs Claude Code for you, and the page shows what it does. This needs Claude Code installed and signed in.');
    steps.push('To have a Claude Code session of your own take the edits instead, run this again with --mcp.');
    say('\nNext:');
    steps.forEach((step, index) => say(`${index + 1}. ${step}`));
    return;
  }
  if (existsSync(mcpFile)) {
    try {
      config = JSON.parse(readFileSync(mcpFile, 'utf8')) as typeof config;
    } catch {
      say(`${shown(project, mcpFile)} is not valid JSON, so it was left alone. Add this server to it yourself:`);
      say(JSON.stringify({ mcpServers: { 'lastword': bridgeCommand(project, agentDir, flag('channel')) ?? '(install Last Word first)' } }, null, 2));
      config = { mcpServers: undefined };
    }
  }
  const entry = bridgeCommand(project, agentDir, flag('channel'));
  if (!entry) {
    say(`${shown(project, mcpFile)} was left alone: the bridge is started from the installed package, and it is not installed yet.`);
  } else if (config.mcpServers !== undefined || !existsSync(mcpFile)) {
    const before = JSON.stringify(config.mcpServers?.['lastword']);
    config.mcpServers = { ...config.mcpServers, 'lastword': entry };
    if (before === JSON.stringify(entry)) {
      say(`${shown(project, mcpFile)} already connects your agent.`);
    } else {
      writeFileSync(mcpFile, `${JSON.stringify(config, null, 2)}\n`);
      say(`${before ? 'Updated' : 'Wrote'} ${shown(project, mcpFile)}: it connects Claude Code, and any agent that reads .mcp.json.`);
    }
  }

  steps.push('Start your dev server and open the app. The round button in its bottom right corner, or Alt+L (Option+L on a Mac), shows the editor and hides it again. "Edit text" (Alt+E) retypes any text; "Note" (Alt+N) pins a request to anything.');
  const where = agentDir === project ? 'this folder' : agentDir;
  // Claude Code starts on "Continue without using this MCP server": say which choice is the right one.
  const approve = 'When it asks about the lastword server, choose "Use this MCP server".';
  if (flag('channel')) {
    steps.push(
      `Start Claude Code in ${where} with: claude --dangerously-load-development-channels server:lastword\n   ${approve} Confirm that the channel is for local development.`,
    );
    steps.push('Send an edit from the page. It wakes the agent by itself.');
  } else {
    steps.push(`Start Claude Code in ${where} (restart it if it is running). ${approve}`);
    steps.push('Tell it: "Watch for Last Word edits." It applies what you send until you stop it.');
  }
  say('\nNext:');
  steps.forEach((step, index) => say(`${index + 1}. ${step}`));
}

async function status(): Promise<void> {
  const root = resolve(option('root') ?? process.cwd());
  const { Hubs } = await import('./mcp/hubs.js');
  const hubs = new Hubs(root);
  const links = await hubs.discover();
  if (!links.length) {
    process.stdout.write(`No running dev server with Last Word was found in ${root}.\n`);
    await hubs.close();
    return;
  }
  for (const link of links) {
    const response = await fetch(`${hubUrl(link.info)}/api/state`, { headers: { 'x-lastword-token': link.info.token } });
    const state = (await response.json()) as HubState;
    const counts = new Map<string, number>();
    for (const edit of state.edits) counts.set(edit.status, (counts.get(edit.status) ?? 0) + 1);
    // This command shows up as an agent for a moment; it does not count.
    const built = state.agent.own;
    const agent = state.agent.waiting
      ? 'your agent is listening'
      : !built?.enabled
        ? 'no agent listening'
        : built.running
          ? 'Claude Code is working'
          : built.available
            ? 'Claude Code ready'
            : built.available === false
              ? 'Claude Code not found'
              : 'looking for Claude Code';
    const summary = [...counts].map(([name, count]) => `${count} ${name}`).join(', ') || 'no edits';
    process.stdout.write(`${shown(root, link.info.root)}  port ${link.info.port}  ${agent}  ${summary}\n`);
  }
  await hubs.close();
}

// Whoever was reading the output has stopped, as `| head` does: there is nobody left to tell.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') process.exit(0);
});

async function main(): Promise<void> {
  const command = process.argv[2];
  if (command === 'mcp') {
    const { runBridge } = await import('./mcp/server.js');
    const root = resolve(option('root') ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd());
    await runBridge({ root, channel: flag('channel') });
    return;
  }
  if (command === 'setup') return setup();
  if (command === 'status') return status();
  if (command === '--version' || command === '-v') {
    process.stdout.write(`${manifestVersion()}\n`);
    return;
  }
  process.stdout.write(HELP);
  if (command && command !== '--help' && command !== '-h' && command !== 'help') process.exitCode = 1;
}

main().catch((error: unknown) => {
  process.stderr.write(`lastword: ${String((error as Error)?.message ?? error)}\n`);
  process.exit(1);
});
