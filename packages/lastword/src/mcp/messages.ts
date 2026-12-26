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

/** What became of an edit that the agent reported, or of the versions it said for a note. */
export function verdict({ status, versions, missed }: Reported): string {
  if (missed) {
    const each = missed.map(({ number, why }) => `version ${number} (${why})`).join(', ');
    return `the person does not see the versions yet, because these do not fit the code: ${each}. Read the files again and say them once more, so that they fit: report this edit again, with only them in "versions", in this order.`;
  }
  if (versions !== undefined && status === 'landed') return `${versions} of the versions fit the code, and the person can compare them on the page. No file was changed.`;
  if (versions === 0) return 'none of the versions can be put in the code as it is. The person sees why.';
  switch (status) {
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
    default:
      return status;
  }
}
