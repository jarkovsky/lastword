import { ProjectIndex } from '../core/project.js';
import type { HubState } from '../shared/protocol.js';
import { Agents } from './agents.js';
import { DevServers } from './devservers.js';
import { Edits } from './edits.js';
import { Ledger } from './ledger.js';
import { Notes } from './notes.js';
import { Rounds } from './rounds.js';
import { Texts } from './texts.js';
import { Trial } from './trial.js';
import { Work } from './work.js';

/** What the hub knows and does for one project, each part with one job. Each knows only those made before it. */
export type Parts = ReturnType<typeof openProject>;

/** `direct` lets the hub write into source files by itself, where it is certain. */
export function openProject(root: string, direct: boolean) {
  const agents = new Agents();
  const index = new ProjectIndex(root);
  const edits = new Edits(root);
  const devServers = new DevServers();
  // The writes are counted from 1 by each hub: a number kept from the one before would name another write.
  for (const edit of edits.all()) delete edit.code;
  const ledger = new Ledger(edits, index, direct, devServers);
  const trial = new Trial(edits, ledger, devServers);
  const texts = new Texts(edits, index, ledger, trial, devServers);
  const notes = new Notes(edits, ledger, trial);
  const rounds = new Rounds(edits, index, ledger, notes, trial);
  const work = new Work(edits, index, ledger, trial, texts, notes, rounds, devServers);

  agents.on('change', () => edits.emit('change'));
  devServers.on('change', () => edits.emit('change'));
  agents.on('leave', (agent) => work.giveBack(agent));

  const state = (): HubState => ({
    edits: edits.all().sort((a, b) => a.createdAt - b.createdAt),
    variations: [...edits.variations.values()],
    agent: agents.presence(),
    writes: direct,
    code: devServers.state(),
    activity: edits.activity,
  });
  return { root, agents, index, edits, devServers, ledger, texts, notes, trial, rounds, work, state };
}
