import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { installedAt, pathWithin } from '../core/paths.js';
import { PACKAGE } from '../shared/protocol.js';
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

const NEW_NEXT_CONFIG = `import { withLastWord } from '${PACKAGE}/next';

export default withLastWord({});
`;

const KEY = process.platform === 'darwin' ? 'Option' : 'Alt';
const START = `Start your dev server, open the app, and press ${KEY}+E. Click a text and retype it. The round button in the corner shows and hides the editor.`;

const say = (line: string): void => void process.stdout.write(`${line}\n`);

/** Adds Last Word to a project. Each part says what it did, and gives the steps that are left to the person. */
export function setup({ root, agentDir = gitRoot(root) ?? root, mcp, channel }: SetupOptions): void {
  if (!installedAt(root, PACKAGE)) {
    // Nothing is installed here: the person knows how their project is put together. A config that names a package that is not there breaks the dev server.
    say(`Last Word is not installed in ${root} yet, so nothing was changed. Run this first:\n\n  ${installCommand(root)}\n\nThen run setup again.`);
    process.exitCode = 1;
    return;
  }
  const left = addPlugin(root);
  if (!left) {
    process.exitCode = 1;
    return;
  }
  const steps = [...left, START, ...(mcp || channel ? connectAgent(root, agentDir, channel) : useBuiltIn())];
  say('\nNext:');
  steps.forEach((step, index) => say(`${index + 1}. ${step}`));
}

/** How this project's package manager adds a dev dependency. Its lockfile says which one it is, here or in a folder above. */
function installCommand(root: string): string {
  const commands: [lockfile: string, command: string][] = [
    ['pnpm-lock.yaml', 'pnpm add -D'],
    ['yarn.lock', 'yarn add -D'],
    ['bun.lock', 'bun add -d'],
    ['bun.lockb', 'bun add -d'],
    ['package-lock.json', 'npm install -D'],
  ];
  for (let folder = root; ; folder = dirname(folder)) {
    const found = commands.find(([lockfile]) => existsSync(join(folder, lockfile)));
    if (found || folder === dirname(folder)) return `${found?.[1] ?? 'npm install -D'} ${PACKAGE}`;
  }
}

function gitRoot(folder: string): string | null {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

// ---- The config of the dev server ----

/** Adds the plugin, and gives what is left to the person. Null when there is no app here. */
function addPlugin(root: string): string[] | null {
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
    say(`No vite.config or next.config found in ${root}. Run this in the folder of your app, or pass --root <dir>.`);
    return null;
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
  'Leave a note for anything that is more than words. The dev server runs your Claude Code for it, which has to be installed and signed in.',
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
    say(`${name} was left alone: Last Word is installed outside ${agentDir}, so a path to it would not work for everyone.`);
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
 * The command that starts the bridge, by its path, so that everyone who clones the project runs the version it is pinned to.
 * Null when the package is not in a folder below the agent's.
 */
function bridgeCommand(root: string, agentDir: string, channel: boolean): { command: string; args: string[] } | null {
  const installed = installedAt(root, PACKAGE);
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
