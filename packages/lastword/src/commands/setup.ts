import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { installedAt, pathWithin } from '../core/paths.js';
import { addToNextConfig, addToViteConfig, linesToAdd } from './config.js';

export interface SetupOptions {
  /** The folder of the app. */
  root: string;
  /** Where the person starts their own agent. The root of the git repository when left out. */
  agentDir?: string;
  /** Connect an agent session of the person's own. */
  mcp: boolean;
  /** The same, and edits wake it when it is idle. */
  channel: boolean;
}

const NEW_NEXT_CONFIG = `import { withLastWord } from 'lastword/next';

export default withLastWord({});
`;

const START =
  'Start your dev server and open the app. The round button in its bottom right corner, or Alt+L (Option+L on a Mac), shows the editor and hides it again. "Edit text" (Alt+E) retypes any text; "Note" (Alt+N) pins a request to anything.';

const say = (line: string): void => void process.stdout.write(`${line}\n`);

/** Adds Last Word to a project. Each part says what it did, and gives the steps that are left to the person. */
export function setup({ root, agentDir = gitRoot(root) ?? root, mcp, channel }: SetupOptions): void {
  const steps = [...checkInstalled(root), ...addPlugin(root), START, ...(mcp || channel ? connectAgent(root, agentDir, channel) : useBuiltIn())];
  say('\nNext:');
  steps.forEach((step, index) => say(`${index + 1}. ${step}`));
}

function gitRoot(folder: string): string | null {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

/** Installing is left to the person, who knows where their copy comes from: nothing is fetched from a registry here. */
function checkInstalled(root: string): string[] {
  if (installedAt(root, 'lastword')) return [];
  say('Last Word is not installed in this project yet.');
  return ['Add Last Word to the dev dependencies of this project, then run this again.'];
}

// ---- The config of the dev server ----

function addPlugin(root: string): string[] {
  // A Next.js app may have a Vite config as well, for its tests.
  const kind = existing(root, 'next') || usesNext(root) ? 'next' : 'vite';
  const name = existing(root, kind);
  if (!name && kind === 'next') {
    // A Next.js app runs without a config file, so there may be none to add to.
    writeFileSync(join(root, 'next.config.mjs'), NEW_NEXT_CONFIG);
    say('Created next.config.mjs with Last Word in it.');
    return [];
  }
  if (!name) {
    say(`No vite.config or next.config found in ${root}.`);
    say('Run this in the folder of your app, or pass --root <dir>. Last Word works with Vite + React and with Next.js.');
    return ['Add the plugin to your dev server config (see the README).'];
  }
  const code = readFileSync(join(root, name), 'utf8');
  const change = kind === 'vite' ? addToViteConfig(code, name) : addToNextConfig(code, name);
  if (change.status === 'unknown') {
    say(`Could not add Last Word to ${name} safely. Add these lines yourself:\n${linesToAdd(kind, code)}`);
    return [`Add the plugin to ${name} (the lines above).`];
  }
  if (change.status === 'changed') writeFileSync(join(root, name), change.code);
  say(change.status === 'changed' ? `Added Last Word to ${name}.` : `${name} already has Last Word.`);
  return [];
}

const existing = (root: string, kind: 'vite' | 'next'): string | undefined =>
  ['ts', 'mts', 'js', 'mjs'].map((extension) => `${kind}.config.${extension}`).find((name) => existsSync(join(root, name)));

function usesNext(root: string): boolean {
  try {
    const { dependencies, devDependencies } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    return 'next' in { ...dependencies, ...devDependencies };
  } catch {
    return false;
  }
}

// ---- The agent ----

const useBuiltIn = (): string[] => [
  'Press Send. The dev server runs Claude Code for you, and the page shows what it does. This needs Claude Code installed and signed in.',
  'To have a Claude Code session of your own take the edits instead, run this again with --mcp.',
];

function connectAgent(root: string, agentDir: string, channel: boolean): string[] {
  addServer(root, agentDir, channel);
  const where = agentDir === root ? 'this folder' : agentDir;
  // Claude Code starts on "Continue without using this MCP server": say which choice is the right one.
  const approve = 'When it asks about the lastword server, choose "Use this MCP server".';
  return channel
    ? [
        `Start Claude Code in ${where} with: claude --dangerously-load-development-channels server:lastword\n   ${approve} Confirm that the channel is for local development.`,
        'Send an edit from the page. It wakes the agent by itself.',
      ]
    : [
        `Start Claude Code in ${where} (restart it if it is running). ${approve}`,
        'Tell it: "Watch for Last Word edits." It applies what you send until you stop it.',
      ];
}

/** Writes the bridge into the `.mcp.json` of the folder the agent is started in. */
function addServer(root: string, agentDir: string, channel: boolean): void {
  const file = join(agentDir, '.mcp.json');
  const name = relative(root, file).split(sep).join('/');
  const server = bridgeCommand(root, agentDir, channel);
  const config = readServers(file);
  if (!server) {
    say(`${name} was left alone: the bridge is started from the installed package, and it is not installed yet.`);
  } else if (!config) {
    say(`${name} could not be read as a list of servers, so it was left alone. Add this server to it yourself:`);
    say(JSON.stringify({ mcpServers: { lastword: server } }, null, 2));
  } else if (JSON.stringify(config.mcpServers.lastword) === JSON.stringify(server)) {
    say(`${name} already connects your agent.`);
  } else {
    say(`${config.mcpServers.lastword ? 'Updated' : 'Wrote'} ${name}: it connects Claude Code, and any agent that reads .mcp.json.`);
    config.mcpServers.lastword = server;
    writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  }
}

/**
 * The command that starts the bridge, by its path, so that it works for everyone who clones the project.
 * Null when the package is not installed: a command that fetched it by name would run whatever a registry holds under that name.
 */
function bridgeCommand(root: string, agentDir: string, channel: boolean): { command: string; args: string[] } | null {
  const installed = installedAt(root, 'lastword');
  const script = installed && pathWithin(agentDir, join(installed, 'dist', 'cli.js'));
  return script ? { command: 'node', args: [`./${script}`, 'mcp', ...(channel ? ['--channel'] : [])] } : null;
}

/** What an `.mcp.json` holds, with an empty list of servers when it has none. Null when no server can be added to it. */
function readServers(file: string): { mcpServers: Record<string, unknown> } | null {
  const plain = (value: unknown): boolean => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!existsSync(file)) return { mcpServers: {} };
  try {
    const config = JSON.parse(readFileSync(file, 'utf8')) as { mcpServers?: Record<string, unknown> };
    const { mcpServers = {} } = config;
    return plain(config) && plain(mcpServers) ? { ...config, mcpServers } : null;
  } catch {
    return null;
  }
}
