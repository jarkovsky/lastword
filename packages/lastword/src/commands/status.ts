import { relative, sep } from 'node:path';
import { hubUrl } from '../hub/ensure.js';
import { runningHubs } from '../mcp/hubs.js';
import { type HubState, TOKEN_HEADER } from '../shared/protocol.js';

/** Prints a line for each running dev server: its folder, its port, its agent and the edits it holds. */
export async function status(root: string): Promise<void> {
  const hubs = await runningHubs(root);
  if (!hubs.length) process.stdout.write(`No running dev server with Last Word was found in ${root}.\n`);
  for (const hub of hubs) {
    const response = await fetch(`${hubUrl(hub)}/api/state`, { headers: { [TOKEN_HEADER]: hub.token } });
    const { agent, edits } = (await response.json()) as HubState;
    const counts = [...Map.groupBy(edits, (edit) => edit.status)].map(([name, some]) => `${some.length} ${name}`);
    const folder = relative(root, hub.root).split(sep).join('/') || '.';
    process.stdout.write(`${folder}  port ${hub.port}  ${agentLine(agent)}  ${counts.join(', ') || 'no edits'}\n`);
  }
}

function agentLine({ waiting, own }: HubState['agent']): string {
  if (waiting) return 'your agent is listening';
  if (!own?.enabled) return 'no agent listening';
  if (own.running) return 'Claude Code is working';
  if (own.available === undefined) return 'looking for Claude Code';
  return own.available ? 'Claude Code ready' : 'Claude Code not found';
}
