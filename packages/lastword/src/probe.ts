import { mkdirSync, watch, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { PROBES } from './probe-files.js';

/**
 * A process of its own (`tellsWithin` in `follow.ts`): says `yes` when the system tells of a file written in the folder
 * it is given within so many milliseconds, and `no` when it does not. It is killed once it has answered.
 */

/** How long the system is given to tell of anything at all in a folder that is watched since a moment ago. */
const READY_MS = 1000;
/** How long it stays quiet before the one write that is timed. */
const QUIET_MS = 60;

const [dir, ms] = process.argv.slice(2);
const heard = new Set<string>();

async function hears(name: string, most: number, meanwhile?: () => void): Promise<boolean> {
  for (const end = Date.now() + most; !heard.has(name) && Date.now() < end; await pause(10)) meanwhile?.();
  return heard.has(name);
}

mkdirSync(dir, { recursive: true });
// The whole folder, the way a dev server watches a project.
watch(dir, { recursive: true }, (_, name) => heard.add(String(name)));
// It may not tell of what was written before it was ready, so the first file is written again and again.
let tells = await hears(PROBES[0], READY_MS, () => writeFileSync(join(dir, PROBES[0]), String(Date.now())));
if (tells) {
  await pause(QUIET_MS);
  writeFileSync(join(dir, PROBES[1]), '');
  tells = await hears(PROBES[1], Number(ms));
}
process.stdout.write(tells ? 'yes' : 'no');
