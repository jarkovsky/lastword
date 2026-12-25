import type { Described } from '../agent/describe.js';
import { DATA_NOTICE } from '../agent/guide.js';
import type { Reported } from '../shared/protocol.js';

/** What the bridge says to its agent in the results of its tools. */

export interface Work {
  /** What the dev server changed in the code itself since the agent's last turn. */
  lastWordChanged: Described[];
  edits: Described[];
  variations: Described[];
  /** What to do with them (`stepsFor`). */
  steps: string[];
  /** How many more are waiting. */
  more: number;
}

/** Hands work to the agent: what to do first, and the data below it. */
export function workMessage({ lastWordChanged, edits, variations, steps, more }: Work, once = false): string {
  const counts = [counted(edits, 'edit', 'edits'), counted(variations, 'request for variations', 'requests for variations')].filter(Boolean);
  const said = [
    ...(edits.length ? ['Make each edit in the code, then call report_edits once with a result for every id.'] : []),
    ...(variations.length ? ['Answer each request for variations with submit_variations; change no code for those.'] : []),
    ...([...edits, ...variations].some((item) => item.handedBefore)
      ? ['Those marked "handedBefore" were given to you earlier and never reported: look whether the change is already in the code, and report them this time.']
      : []),
    ...steps,
    more ? `${more} more are waiting: call wait_for_edits again when these are done.` : `When these are done, ${nextStep(once)}.`,
  ];
  const data = {
    ...(lastWordChanged.length ? { lastWordChanged } : {}),
    ...(edits.length ? { edits } : {}),
    ...(variations.length ? { variations } : {}),
  };
  return [`${counts.join(' and ')} from Last Word. ${said.join(' ')}`, DATA_NOTICE, '', JSON.stringify(data, null, 1)].join('\n');
}

const counted = (items: unknown[], one: string, more: string): string => (items.length ? `${items.length} ${items.length === 1 ? one : more}` : '');

/** What the agent does next: one that watches goes on waiting, one that came for what was waiting looks once more. */
export function nextStep(once: boolean): string {
  return once
    ? 'call wait_for_edits with timeout_seconds 0 once more, in case more came in'
    : 'call wait_for_edits again to keep watching';
}

/** What became of an edit, or of a turn of a note's versions, that the agent reported. */
export function verdict({ status, version }: Reported): string {
  switch (version ?? status) {
    case 'landed':
      return 'landed. The change was confirmed.';
    case 'applied':
      return 'applied. The page confirms it when it re-renders.';
    case 'failed':
      return 'recorded as failed. The person sees your note.';
    case 'pending':
      return 'the person took this edit back before you finished. Nothing more to do.';
    case 'unknown':
      return 'no such edit. The person may have discarded it.';
    case 'shown':
      return 'the page has taken the picture of this version. Its next step, putting it back, is waiting for you.';
    case 'same':
      return 'this version looked exactly as the element did before, so it is not offered. Its next step, putting it back, is waiting for you.';
    case 'unseen':
      return 'no page took a picture of this version. Its next step, putting it back, is waiting for you.';
    case 'next':
      return 'recorded. Its next step is waiting for you.';
    case 'ready':
      return 'the code is as it was, and the versions are ready for the person to compare.';
    default:
      return status;
  }
}
