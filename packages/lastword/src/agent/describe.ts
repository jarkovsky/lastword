import { resolve } from 'node:path';
import { pathWithin } from '../core/paths.js';
import { type Stamp, parseStamp } from '../core/stamp.js';
import { type Clip, type Edit, type MadeLog, PAGE_TAG, type SelfWrite, type Turn, type VariationRequest, type Versions } from '../shared/protocol.js';

/**
 * Turns the hub's records into what an agent reads: names that need no explanation, and paths from the folder
 * it works in (`base`), which need not be the folder of the project (`root`).
 */

/** Something an agent is handed, as it reads it. */
export type Described = Record<string, unknown>;
/** How a file of the project is named to the agent. */
type Seen = (file: string) => string;

const MAX_CALLERS = 5;
const MAX_CONTEXT = 400;
const MAX_SURROUNDINGS = 1500;
/** How much of a note's earlier conversation an agent is told: the latest turns, each so long. */
const MAX_EARLIER = 12;
const MAX_TURN = 600;

const cut = (text: string, length: number): string => (text.length > length ? `${text.slice(0, length)}…` : text);

const seenFrom = (base: string, root: string): Seen => (file) => pathWithin(base, resolve(root, file)) ?? resolve(root, file);

const placeOf = (seen: Seen, { file, line, column }: Stamp): string => `${seen(file)}:${line}:${column}`;

function stampOf(seen: Seen, value: string): string {
  const stamp = parseStamp(value);
  return stamp ? placeOf(seen, stamp) : value;
}

/** `made` is what the hub knows of what was replaced in the code for a note so far. */
export function describeEdit(edit: Edit, base: string, root: string, made?: MadeLog): Described {
  const seen = seenFrom(base, root);
  const aboutPage = edit.target.tag === PAGE_TAG;
  return {
    id: edit.id,
    kind: edit.kind,
    page: edit.page,
    ...(edit.kind === 'text' ? { from: edit.before, to: edit.after } : {}),
    ...(edit.kind === 'block' ? { beforeHtml: edit.beforeHtml ?? '', afterHtml: edit.afterHtml ?? '' } : {}),
    ...(edit.kind === 'note' ? describeNote(edit, seen, made) : {}),
    ...(aboutPage ? { about: 'the whole page' } : describePlace(edit, seen)),
    ...(edit.reach > 0 ? { alsoShownIn: edit.reach } : {}),
    ...(edit.reverts ? { undoesEarlierEdit: true } : {}),
    ...(edit.previous ? { lastAttempt: edit.previous } : {}),
  };
}

/** Whether the agent is to put a note's code back. It is then handed neither the request nor what was recorded for it. */
const putsBack = (edit: Edit): boolean => !!edit.undo || edit.versions?.turn === 'back';

const earlierOf = (edit: Edit): Turn[] => edit.thread?.slice(-MAX_EARLIER) ?? [];

/** The clips an agent is handed with an edit. */
export function clipsOf(edit: Edit): Clip[] {
  return putsBack(edit) ? [] : [edit, ...earlierOf(edit)].flatMap(({ clip }) => clip ?? []);
}

function describeNote(edit: Edit, seen: Seen, made?: MadeLog): Described {
  const recorded = (clip?: Clip): Described => (clip && !putsBack(edit) ? { clip: describeClip(clip, seen) } : {});
  const earlier = earlierOf(edit).map((turn) => {
    if (turn.by === 'agent') return { you: cut(turn.text, MAX_TURN) };
    if (turn.by === 'lastword') return { lastWord: cut(turn.text, MAX_TURN) };
    return turn.undo ? { personTurnedItDown: true } : { person: cut(turn.text, MAX_TURN), ...recorded(turn.clip) };
  });
  return {
    ...(edit.undo ? { undo: true } : putsBack(edit) ? {} : { note: edit.note ?? '' }),
    ...(edit.versions?.turn ? { versions: describeVersions(edit.versions) } : {}),
    ...recorded(edit.clip),
    ...(earlier.length ? { earlier } : {}),
    ...(made ? describeMade(made, seen) : {}),
    ...(edit.target.tag === PAGE_TAG ? {} : { ...(edit.quote ? { quote: cut(edit.quote, MAX_CONTEXT) } : {}), text: cut(edit.before, MAX_CONTEXT) }),
  };
}

function describeMade({ list, partial }: MadeLog, seen: Seen): Described {
  const made = list.map((one) => ({
    file: seen(one.file),
    ...(one.from !== undefined && one.to !== undefined ? { replaced: one.from, with: one.to } : { textNotKept: true }),
    ...(one.all ? { everywhere: true } : {}),
  }));
  return {
    ...(made.length ? { made } : {}),
    ...(list.some((one) => one.shared) ? { madeWithOtherEdits: true } : {}),
    ...(partial ? { madeIsIncomplete: true } : {}),
  };
}

/** What to do now for a note's versions, and what was built before. */
function describeVersions({ turn, count, chosen, list }: Versions): Described {
  if (turn === 'back') return { putBack: true };
  const built = list.map((version) => cut(version.says, MAX_TURN));
  if (turn === 'use') return { use: chosen, built };
  return { count, build: list.length + 1, ...(built.length ? { built } : {}) };
}

/** The pictures of a clip, as files to read, and what moved while it ran. Its film is for the person and is never named. */
function describeClip({ seconds, frames, motion }: Clip, seen: Seen): Described {
  const movements = motion?.movements.map(({ duration, delay, startedAt, ...movement }) => ({
    ...movement,
    durationMs: duration,
    delayMs: delay,
    startedAtSeconds: startedAt,
  }));
  return {
    lastedSeconds: seconds,
    frames: frames.map(({ file, at, element }) => ({ file: seen(file), atSeconds: at, ...(element ? { element } : {}) })),
    ...(movements?.length ? { movements } : {}),
    ...(motion?.leftOut ? { movementsLeftOut: motion.leftOut } : {}),
  };
}

/** Where the element is written, and for a text its words. For anything else, a resolution only says where the element's first words are. */
function describePlace({ kind, target, resolution }: Pick<Edit, 'kind' | 'target' | 'resolution'>, seen: Seen): Described {
  const element: Described = { tag: target.tag };
  if (target.parent) element.at = stampOf(seen, target.parent);
  else if (kind !== 'text' && resolution?.kind === 'literal') element.firstWordsAt = placeOf(seen, resolution.source);
  if (target.callers.length) element.inside = target.callers.slice(0, MAX_CALLERS).map((stamp) => stampOf(seen, stamp));
  if (target.context) element.near = cut(target.context, 120);
  return { ...(kind === 'text' ? describeSource(resolution, seen) : {}), element };
}

function describeSource(resolution: Edit['resolution'], seen: Seen): Described {
  switch (resolution?.kind) {
    case 'literal':
      return {
        source: placeOf(seen, resolution.source),
        sourceFoundBy: resolution.confidence === 'search' ? 'search' : 'element',
        ...(resolution.attribute ? { attribute: resolution.attribute } : {}),
      };
    case 'mixed':
      return {
        source: placeOf(seen, resolution.source),
        sourceFoundBy: 'element',
        parts: resolution.parts.map((part) => ({ text: part.text, is: part.fixed ? 'written' : 'data' })),
      };
    case 'ambiguous':
      return { candidates: resolution.candidates.map((candidate) => placeOf(seen, candidate)) };
    case 'data':
      return { source: null };
    default:
      return {};
  }
}

export function describeVariation(request: VariationRequest, base: string, root: string): Described {
  return {
    id: request.id,
    page: request.page,
    text: request.text,
    count: request.count,
    ...(request.instruction ? { instruction: request.instruction } : {}),
    ...(request.surroundings ? { surroundings: cut(request.surroundings, MAX_SURROUNDINGS) } : {}),
    ...describePlace({ kind: 'text', target: request.target }, seenFrom(base, root)),
  };
}

/** What the dev server changed in the code itself since the agent's last turn, file by file. */
export function describeSelfWrites(writes: SelfWrite[], base: string, root: string): Described[] {
  const seen = seenFrom(base, root);
  return writes.map((one) => ({ file: seen(one.file), lastWord: one.did, note: cut(one.note, MAX_TURN) }));
}
